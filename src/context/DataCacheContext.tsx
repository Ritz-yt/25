import React, { createContext, useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { supabase } from '../lib/supabase';

interface CacheEntry<T> {
  data: T | null;
  timestamp: number;
  loading: boolean;
  error: string | null;
  backgroundFetching?: boolean;
}

interface DataCache {
  [key: string]: CacheEntry<any>;
}

interface DataCacheContextType {
  cache: DataCache;
  // Get cached data instantly, fetch in background if expired
  getCachedData: <T>(key: string, fetcher: () => Promise<T>, maxAge?: number) => Promise<T>;
  // Invalidate specific cache key
  invalidateCache: (key: string) => void;
  // Invalidate all cache
  invalidateAllCache: () => void;
  // Force refetch of specific key
  forceRefetch: (key: string) => void;
  // Update cache manually
  updateCache: (key: string, data: any) => void;
  // Get cache state (for components that need to react to loading)
  getCacheState: (key: string) => CacheEntry<any>;
}

const DataCacheContext = createContext<DataCacheContextType | undefined>(undefined);

// Cache duration: 30 minutes (ensures stable pages during navigation without constant refreshes)
const CACHE_DURATION = 30 * 60 * 1000;

export function DataCacheProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [cache, setCache] = useState<DataCache>({});
  const subscriptionsRef = useRef<Map<string, any>>(new Map());
  const fetchTimeoutRef = useRef<Map<string, NodeJS.Timeout>>(new Map());

  // Setup comprehensive realtime subscriptions at app level
  useEffect(() => {
    if (!user) return;

    const subscriptions = subscriptionsRef.current;
    let channelsToCleanup: any[] = [];
    const refreshTimeoutRef = new Map<string, NodeJS.Timeout>();

    const setupSubscription = (tableName: string, channelName: string, filter?: string) => {
      try {
        const channelConfig = {
          event: '*',
          schema: 'public',
          table: tableName,
        };

        const channel = supabase
          .channel(channelName, { realtime: { self: true } })
          .on('postgres_changes', channelConfig, (payload) => {
            // Don't invalidate immediately - schedule a refresh instead
            // This prevents flashing and maintains cache stability
            setCache((prev) => {
              const newCache = { ...prev };
              Object.keys(newCache).forEach((key) => {
                // If key contains the table name, mark for background refresh instead of immediate invalidation
                if (key.includes(tableName.toLowerCase())) {
                  const debounceKey = `${key}_realtime`;

                  // Clear any existing timeout
                  const existingTimeout = refreshTimeoutRef.get(debounceKey);
                  if (existingTimeout) clearTimeout(existingTimeout);

                  // Schedule a background refresh in 2 seconds (debounced to avoid hammering)
                  const timeout = setTimeout(() => {
                    setCache((prevCache) => ({
                      ...prevCache,
                      [key]: { ...prevCache[key], timestamp: 0 }, // Mark as expired for next fetch
                    }));
                    refreshTimeoutRef.delete(debounceKey);
                  }, 2000);

                  refreshTimeoutRef.set(debounceKey, timeout);
                }
              });
              return newCache;
            });
          })
          .subscribe();

        subscriptions.set(channelName, channel);
        channelsToCleanup.push(channel);
      } catch (err) {
        console.warn(`Failed to setup subscription for ${tableName}:`, err);
      }
    };

    // Setup subscriptions for all relevant tables
    setupSubscription('contracts', `contracts_${user.id}`);
    setupSubscription('contract_milestones', 'contract_milestones');
    setupSubscription('milestone_tasks', 'milestone_tasks');
    setupSubscription('field_verification', 'field_verification');
    setupSubscription('task_evidence', 'task_evidence');
    setupSubscription('contract_attachments', 'contract_attachments');
    setupSubscription('contract_comments', 'contract_comments');
    setupSubscription('projects_page_jobs', 'projects_page_jobs');
    setupSubscription('project_team_chat', 'project_team_chat');
    setupSubscription('contractor_profiles', `contractor_${user.id}`);

    return () => {
      subscriptions.forEach((sub) => {
        try {
          supabase.removeChannel(sub);
        } catch (err) {
          console.warn('Error removing subscription:', err);
        }
      });
      subscriptions.clear();
      // Cleanup all refresh timeouts
      refreshTimeoutRef.forEach(timeout => clearTimeout(timeout));
      refreshTimeoutRef.clear();
      channelsToCleanup = [];
    };
  }, [user]);

  // Cleanup fetch timeouts on unmount
  useEffect(() => {
    return () => {
      fetchTimeoutRef.current.forEach((timeout) => clearTimeout(timeout));
      fetchTimeoutRef.current.clear();
    };
  }, []);

  const isCacheValid = (entry: CacheEntry<any>, maxAge: number) => {
    return Date.now() - entry.timestamp < maxAge;
  };

  const getCachedData = useCallback(
    async <T,>(key: string, fetcher: () => Promise<T>, maxAge: number = CACHE_DURATION): Promise<T> => {
      // Check if we have valid cached data
      const existingEntry = cache[key];
      if (existingEntry?.data !== undefined && existingEntry?.data !== null && isCacheValid(existingEntry, maxAge)) {
        // Cached data is valid, but fetch in background to keep it fresh
        // Don't await this - let it happen in the background
        if (!existingEntry.backgroundFetching) {
          const timeoutKey = `${key}_fetch`;
          const existingTimeout = fetchTimeoutRef.current.get(timeoutKey);
          if (existingTimeout) clearTimeout(existingTimeout);

          // Debounce background fetch to avoid hammering server
          const timeout = setTimeout(async () => {
            try {
              setCache((prev) => ({
                ...prev,
                [key]: { ...prev[key], backgroundFetching: true },
              }));

              const data = await fetcher();

              setCache((prev) => ({
                ...prev,
                [key]: {
                  data,
                  timestamp: Date.now(),
                  loading: false,
                  error: null,
                  backgroundFetching: false,
                },
              }));
            } catch (err: any) {
              setCache((prev) => ({
                ...prev,
                [key]: {
                  ...prev[key],
                  backgroundFetching: false,
                  error: err.message || 'Background fetch failed',
                },
              }));
            }
            fetchTimeoutRef.current.delete(timeoutKey);
          }, 1000); // Debounce by 1 second

          fetchTimeoutRef.current.set(timeoutKey, timeout);
        }

        return existingEntry.data as T;
      }

      // No valid cache, show loading and fetch
      setCache((prev) => ({
        ...prev,
        [key]: {
          data: existingEntry?.data || null,
          timestamp: existingEntry?.timestamp || 0,
          loading: true,
          error: null,
          backgroundFetching: false,
        },
      }));

      try {
        const data = await fetcher();

        setCache((prev) => ({
          ...prev,
          [key]: {
            data,
            timestamp: Date.now(),
            loading: false,
            error: null,
            backgroundFetching: false,
          },
        }));

        return data;
      } catch (err: any) {
        const errorMsg = err.message || 'Failed to fetch data';
        setCache((prev) => ({
          ...prev,
          [key]: {
            ...prev[key],
            loading: false,
            error: errorMsg,
            backgroundFetching: false,
          },
        }));
        throw err;
      }
    },
    [cache]
  );

  const invalidateCache = useCallback((key: string) => {
    setCache((prev) => ({
      ...prev,
      [key]: { ...prev[key], timestamp: 0 },
    }));
  }, []);

  const invalidateAllCache = useCallback(() => {
    setCache((prev) => {
      const newCache = { ...prev };
      Object.keys(newCache).forEach((key) => {
        newCache[key] = { ...newCache[key], timestamp: 0 };
      });
      return newCache;
    });
  }, []);

  const forceRefetch = useCallback((key: string) => {
    setCache((prev) => ({
      ...prev,
      [key]: { ...prev[key], timestamp: 0, loading: true },
    }));
  }, []);

  const updateCache = useCallback((key: string, data: any) => {
    setCache((prev) => ({
      ...prev,
      [key]: {
        data,
        timestamp: Date.now(),
        loading: false,
        error: null,
      },
    }));
  }, []);

  const getCacheState = useCallback((key: string) => {
    return cache[key] || { data: null, timestamp: 0, loading: false, error: null };
  }, [cache]);

  const value: DataCacheContextType = {
    cache,
    getCachedData,
    invalidateCache,
    invalidateAllCache,
    forceRefetch,
    updateCache,
    getCacheState,
  };

  return (
    <DataCacheContext.Provider value={value}>
      {children}
    </DataCacheContext.Provider>
  );
}

export function useDataCache() {
  const context = React.useContext(DataCacheContext);
  if (context === undefined) {
    throw new Error('useDataCache must be used within DataCacheProvider');
  }
  return context;
}
