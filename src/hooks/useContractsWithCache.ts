import { useEffect, useState, useMemo } from 'react';
import { useDataCache } from '../context/DataCacheContext';
import { supabase } from '../lib/supabase';

export interface ContractMilestone {
  id: string;
  contract_id: string;
  milestone_number: number;
  milestone_name: string;
  percentage_of_contract: number;
  amount_ugx: number;
  currency_code: string;
  description?: string;
  due_date: string;
  status: string;
  field_verification?: any;
  milestone_tasks?: any[];
}

export interface Contract {
  id: string;
  contract_number: string;
  client_name: string;
  client_email?: string;
  client_contact_person?: string;
  contract_amount: number;
  currency_code: string;
  contract_start_date: string;
  contract_end_date: string;
  status: string;
  contract_document_url?: string;
  created_at?: string;
  updated_at?: string;
  milestones: ContractMilestone[];
}

/**
 * Hook that provides instant contract loading with real-time background updates
 * Returns cached data immediately, fetches fresh data in background
 */
export function useContractsWithCache(contractorId: string | null) {
  const { getCachedData, cache, forceRefetch } = useDataCache();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!contractorId) {
      setLoading(false);
      return;
    }

    const cacheKey = `contracts_${contractorId}`;

    const fetchContracts = async () => {
      try {
        await getCachedData(
          cacheKey,
          async () => {
            const { data: contractsData, error: contractsError } = await supabase
              .from('contracts')
              .select('*')
              .eq('contractor_id', contractorId)
              .order('contract_start_date', { ascending: false });

            if (contractsError) throw contractsError;

            const contractsWithMilestones = await Promise.all(
              (contractsData || []).map(async (contract) => {
                const { data: milestonesData } = await supabase
                  .from('contract_milestones')
                  .select('*')
                  .eq('contract_id', contract.id)
                  .order('milestone_number', { ascending: true });

                const milestonesWithData = await Promise.all(
                  (milestonesData || []).map(async (milestone) => {
                    const { data: verificationsData } = await supabase
                      .from('field_verification')
                      .select('*')
                      .eq('milestone_id', milestone.id)
                      .order('photo_upload_timestamp', { ascending: false })
                      .limit(1);

                    const { data: tasksData } = await supabase
                      .from('milestone_tasks')
                      .select('*')
                      .eq('milestone_id', milestone.id)
                      .order('task_order', { ascending: true });

                    return {
                      ...milestone,
                      field_verification: verificationsData?.[0] || null,
                      milestone_tasks: tasksData || [],
                    };
                  })
                );

                return {
                  ...contract,
                  milestones: milestonesWithData,
                };
              })
            );

            return contractsWithMilestones;
          }
        );

        setError(null);
        setLoading(false);
      } catch (err: any) {
        setError(err.message || 'Failed to load contracts');
        console.error('Error loading contracts:', err);
        setLoading(false);
      }
    };

    fetchContracts();
  }, [contractorId]);

  const cacheKey = contractorId ? `contracts_${contractorId}` : null;
  const contracts = (cacheKey && cache[cacheKey]?.data) || [];

  // Memoize return value to prevent infinite loops in components that depend on contracts
  // Only include data values in dependencies, not functions (they're closed over)
  return useMemo(() => ({
    contracts,
    loading,
    error,
    refetch: async () => {
      if (!cacheKey) return;
      forceRefetch(cacheKey);
      setLoading(true);
    },
  }), [contracts, loading, error]);
}
