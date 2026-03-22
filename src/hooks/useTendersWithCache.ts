import { useEffect, useState, useMemo } from 'react';
import { useDataCache } from '../context/DataCacheContext';
import { supabase } from '../lib/supabase';

export interface Tender {
  id: string;
  client_name: string;
  client_type: 'government' | 'ngo' | 'private';
  description: string;
  budget: number;
  currency: string;
  start_date: string;
  end_date: string;
  document_url: string;
  created_at: string;
}

export function useTendersWithCache() {
  const { getCachedData, cache, forceRefetch } = useDataCache();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const cacheKey = 'tenders_all';

    const fetchTenders = async () => {
      try {
        await getCachedData(cacheKey, async () => {
          const { data, error: fetchError } = await supabase
            .from('tenders')
            .select('*')
            .order('created_at', { ascending: false });

          if (fetchError) throw fetchError;
          return data || [];
        });

        setError(null);
        setLoading(false);
      } catch (err: any) {
        setError(err.message || 'Failed to load tenders');
        setLoading(false);
      }
    };

    fetchTenders();
  }, []);

  const cacheKey = 'tenders_all';
  const tenders = (cache[cacheKey]?.data || []) as Tender[];

  // Memoize return value to prevent infinite loops in components that depend on tenders
  // Only include data values in dependencies, not functions (they're closed over)
  return useMemo(() => ({
    tenders,
    loading,
    error,
    refetch: async () => {
      forceRefetch(cacheKey);
      setLoading(true);
    },
  }), [tenders, loading, error]);
}
