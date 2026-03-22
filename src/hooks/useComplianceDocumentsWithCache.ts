import { useEffect, useState, useMemo } from 'react';
import { useDataCache } from '../context/DataCacheContext';
import { supabase } from '../lib/supabase';

export interface ComplianceDocument {
  id: string;
  reminder_type: string;
  document_name: string;
  expiry_date: string;
  status: string;
  document_url: string;
  created_at: string;
  last_reminder_sent_at: string | null;
}

export function useComplianceDocumentsWithCache(userId: string | null) {
  const { getCachedData, cache, forceRefetch } = useDataCache();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }

    const cacheKey = `compliance_documents_${userId}`;

    const fetchDocuments = async () => {
      try {
        await getCachedData(cacheKey, async () => {
          const { data, error: fetchError } = await supabase
            .from('tax_reminders')
            .select('*')
            .eq('contractor_id', userId)
            .order('expiry_date', { ascending: true });

          if (fetchError) throw fetchError;
          return data || [];
        });

        setError(null);
        setLoading(false);
      } catch (err: any) {
        setError(err.message || 'Failed to load documents');
        setLoading(false);
      }
    };

    fetchDocuments();
  }, [userId]);

  const cacheKey = userId ? `compliance_documents_${userId}` : null;
  const documents = ((cacheKey && cache[cacheKey]?.data) || []) as ComplianceDocument[];

  // Memoize return value to prevent infinite loops in components that depend on documents
  // Only include data values in dependencies, not functions (they're closed over)
  return useMemo(() => ({
    documents,
    loading,
    error,
    refetch: async () => {
      if (!cacheKey) return;
      forceRefetch(cacheKey);
      setLoading(true);
    },
  }), [documents, loading, error]);
}
