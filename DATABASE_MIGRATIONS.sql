-- ============================================================================
-- MIGRATION: Task Management System - Comprehensive
-- ============================================================================
-- Adds task execution capabilities with evidence tracking, checklists, 
-- vendor tracking, and sharing to contracts

-- ============================================================================
-- 1. EXTEND MILESTONE_TASKS TABLE
-- ============================================================================

ALTER TABLE public.milestone_tasks ADD COLUMN IF NOT EXISTS priority VARCHAR(20) DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high'));
ALTER TABLE public.milestone_tasks ADD COLUMN IF NOT EXISTS due_date TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.milestone_tasks ADD COLUMN IF NOT EXISTS budget_amount NUMERIC(15,2);
ALTER TABLE public.milestone_tasks ADD COLUMN IF NOT EXISTS deliverables TEXT;
ALTER TABLE public.milestone_tasks ADD COLUMN IF NOT EXISTS sop_protocol TEXT;

-- Checklist items as JSONB array: [{id, label, is_completed, completed_at, deadline}]
ALTER TABLE public.milestone_tasks ADD COLUMN IF NOT EXISTS checklist_items JSONB DEFAULT '[]'::jsonb;

-- Vendor items as JSONB array: [{id, name, unit_cost, quantity, total, vendor_name, vendor_contact}]
ALTER TABLE public.milestone_tasks ADD COLUMN IF NOT EXISTS vendor_items JSONB DEFAULT '[]'::jsonb;

-- Assigned contacts as JSONB array: [{id, name, email, phone, role}]
ALTER TABLE public.milestone_tasks ADD COLUMN IF NOT EXISTS assigned_contacts JSONB DEFAULT '[]'::jsonb;

-- Declaration fields
ALTER TABLE public.milestone_tasks ADD COLUMN IF NOT EXISTS declaration_accepted BOOLEAN DEFAULT FALSE;
ALTER TABLE public.milestone_tasks ADD COLUMN IF NOT EXISTS declaration_accepted_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.milestone_tasks ADD COLUMN IF NOT EXISTS declaration_accepted_by_email VARCHAR(255);
ALTER TABLE public.milestone_tasks ADD COLUMN IF NOT EXISTS declaration_text TEXT DEFAULT 'I declare that the information and evidence submitted is true and accurate. I accept full responsibility and liability for the work completed and submitted.';

-- Track when task completion evidence is submitted
ALTER TABLE public.milestone_tasks ADD COLUMN IF NOT EXISTS task_evidence_submitted_at TIMESTAMP WITH TIME ZONE;

-- Create indexes for performance
CREATE INDEX IF NOT EXISTS idx_milestone_tasks_priority 
    ON public.milestone_tasks(priority);

CREATE INDEX IF NOT EXISTS idx_milestone_tasks_due_date 
    ON public.milestone_tasks(due_date);

-- ============================================================================
-- 2. CREATE TASK_EVIDENCE TABLE
-- ============================================================================
-- Stores evidence/proof of work uploaded for individual tasks
-- Evidence stays in Projects until user chooses to share to Contracts

CREATE TABLE IF NOT EXISTS public.task_evidence (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    milestone_task_id UUID NOT NULL REFERENCES public.milestone_tasks(id) ON DELETE CASCADE,
    contract_id UUID NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
    milestone_id UUID NOT NULL REFERENCES public.contract_milestones(id) ON DELETE CASCADE,
    
    -- File information
    file_url TEXT NOT NULL,
    file_name TEXT NOT NULL,
    file_type VARCHAR(20) NOT NULL CHECK (file_type IN ('image', 'video', 'document')),
    file_size INTEGER,
    
    -- Evidence metadata
    evidence_title TEXT NOT NULL,
    evidence_description TEXT,
    evidence_category VARCHAR(50),
    
    -- Submission tracking
    uploaded_by_user_id UUID REFERENCES auth.users(id),
    uploaded_by_email VARCHAR(255),
    uploaded_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    
    -- Sharing to Contracts
    shared_field_verification_id UUID REFERENCES public.field_verification(id) ON DELETE SET NULL,
    shared_to_milestone_at TIMESTAMP WITH TIME ZONE,
    
    -- Optional: capture signer info at upload time
    signed_by_email VARCHAR(255),
    signed_at TIMESTAMP WITH TIME ZONE,
    
    -- Metadata for gallery
    thumbnail_url TEXT,
    metadata JSONB DEFAULT '{}'::jsonb,
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Indexes for queries
CREATE INDEX IF NOT EXISTS idx_task_evidence_milestone_task_id 
    ON public.task_evidence(milestone_task_id);

CREATE INDEX IF NOT EXISTS idx_task_evidence_contract_id 
    ON public.task_evidence(contract_id);

CREATE INDEX IF NOT EXISTS idx_task_evidence_shared_verification_id 
    ON public.task_evidence(shared_field_verification_id);

CREATE INDEX IF NOT EXISTS idx_task_evidence_uploaded_at 
    ON public.task_evidence(uploaded_at DESC);

-- Enable RLS
ALTER TABLE public.task_evidence ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 3. RLS POLICIES FOR TASK_EVIDENCE
-- ============================================================================

-- Drop existing policies if any
DROP POLICY IF EXISTS "Users can view task evidence for their contracts" ON public.task_evidence;
DROP POLICY IF EXISTS "Users can insert task evidence for their contracts" ON public.task_evidence;
DROP POLICY IF EXISTS "Users can update task evidence for their contracts" ON public.task_evidence;
DROP POLICY IF EXISTS "Users can delete task evidence for their contracts" ON public.task_evidence;

-- View policy
CREATE POLICY "Users can view task evidence for their contracts"
    ON public.task_evidence FOR SELECT
    USING (
        contract_id IN (
            SELECT id FROM public.contracts
            WHERE contractor_id IN (
                SELECT id FROM public.contractor_profiles
                WHERE user_id = auth.uid()
            )
        )
    );

-- Insert policy
CREATE POLICY "Users can insert task evidence for their contracts"
    ON public.task_evidence FOR INSERT
    WITH CHECK (
        contract_id IN (
            SELECT id FROM public.contracts
            WHERE contractor_id IN (
                SELECT id FROM public.contractor_profiles
                WHERE user_id = auth.uid()
            )
        )
    );

-- Update policy (can modify if not yet shared)
CREATE POLICY "Users can update task evidence for their contracts"
    ON public.task_evidence FOR UPDATE
    USING (
        contract_id IN (
            SELECT id FROM public.contracts
            WHERE contractor_id IN (
                SELECT id FROM public.contractor_profiles
                WHERE user_id = auth.uid()
            )
        )
    );

-- Delete policy
CREATE POLICY "Users can delete task evidence for their contracts"
    ON public.task_evidence FOR DELETE
    USING (
        contract_id IN (
            SELECT id FROM public.contracts
            WHERE contractor_id IN (
                SELECT id FROM public.contractor_profiles
                WHERE user_id = auth.uid()
            )
        )
    );

-- Grant permissions
GRANT ALL ON TABLE public.task_evidence TO authenticated;
GRANT ALL ON TABLE public.task_evidence TO service_role;

-- ============================================================================
-- 4. TRIGGER FOR UPDATED_AT
-- ============================================================================

CREATE OR REPLACE FUNCTION public.update_task_evidence_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS task_evidence_updated_at_trigger ON public.task_evidence;

CREATE TRIGGER task_evidence_updated_at_trigger
    BEFORE UPDATE ON public.task_evidence
    FOR EACH ROW
    EXECUTE FUNCTION public.update_task_evidence_updated_at();

-- ============================================================================
-- 5. FUNCTION TO SHARE TASK EVIDENCE TO MILESTONE (creates field_verification)
-- ============================================================================
-- When user shares task evidence to Contracts, this creates field_verification
-- using the same file URL to avoid duplication

CREATE OR REPLACE FUNCTION public.share_task_evidence_to_milestone(
    p_task_evidence_id UUID,
    p_milestone_id UUID
) RETURNS TABLE(
    success BOOLEAN,
    field_verification_id UUID,
    message TEXT
) AS $$
DECLARE
    v_task_evidence task_evidence;
    v_field_verification_id UUID;
BEGIN
    -- Fetch the task evidence
    SELECT * INTO v_task_evidence
    FROM public.task_evidence
    WHERE id = p_task_evidence_id;

    IF v_task_evidence IS NULL THEN
        RETURN QUERY SELECT FALSE, NULL::UUID, 'Task evidence not found'::TEXT;
        RETURN;
    END IF;

    -- Create field_verification with same file URL
    INSERT INTO public.field_verification (
        milestone_id,
        contractor_id,
        task_name,
        task_description,
        photo_url,
        photo_upload_timestamp,
        photo_metadata,
        verification_status,
        created_at
    ) VALUES (
        p_milestone_id,
        (SELECT contractor_id FROM public.contracts WHERE id = v_task_evidence.contract_id),
        v_task_evidence.evidence_title,
        v_task_evidence.evidence_description,
        v_task_evidence.file_url,
        NOW(),
        v_task_evidence.metadata,
        'pending'::VARCHAR,
        NOW()
    ) RETURNING public.field_verification.id INTO v_field_verification_id;

    -- Update task_evidence to track sharing
    UPDATE public.task_evidence
    SET 
        shared_field_verification_id = v_field_verification_id,
        shared_to_milestone_at = NOW(),
        updated_at = NOW()
    WHERE id = p_task_evidence_id;

    RETURN QUERY SELECT TRUE, v_field_verification_id, 'Evidence shared to milestone'::TEXT;

EXCEPTION WHEN OTHERS THEN
    RETURN QUERY SELECT FALSE, NULL::UUID, SQLERRM::TEXT;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT ALL ON FUNCTION public.share_task_evidence_to_milestone(UUID, UUID) 
    TO authenticated, service_role;

-- ============================================================================
-- 6. UPDATE TRIGGER TO SYNC TASK STATUS WHEN EVIDENCE UPLOADED
-- ============================================================================
-- When task_evidence is inserted, mark task as "evidence_submitted" if pending

CREATE OR REPLACE FUNCTION public.on_task_evidence_uploaded()
RETURNS TRIGGER AS $$
BEGIN
    -- Update task status to evidence_submitted if it's pending
    UPDATE public.milestone_tasks
    SET 
        status = 'evidence_submitted',
        evidence_submitted_at = NOW(),
        task_evidence_submitted_at = NOW(),
        updated_at = NOW()
    WHERE id = NEW.milestone_task_id
    AND status = 'pending';

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_task_evidence_uploaded_trigger ON public.task_evidence;

CREATE TRIGGER on_task_evidence_uploaded_trigger
    AFTER INSERT ON public.task_evidence
    FOR EACH ROW
    EXECUTE FUNCTION public.on_task_evidence_uploaded();

GRANT ALL ON FUNCTION public.on_task_evidence_uploaded() 
    TO authenticated, service_role;

-- ============================================================================
-- 7. HELPER FUNCTION TO GET TASK WITH ALL DETAILS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_milestone_task_details(
    p_task_id UUID
) RETURNS TABLE(
    id UUID,
    milestone_id UUID,
    contract_id UUID,
    title TEXT,
    description TEXT,
    status VARCHAR,
    priority VARCHAR,
    due_date TIMESTAMP WITH TIME ZONE,
    budget_amount NUMERIC,
    deliverables TEXT,
    sop_protocol TEXT,
    checklist_items JSONB,
    vendor_items JSONB,
    assigned_contacts JSONB,
    declaration_accepted BOOLEAN,
    declaration_text TEXT,
    assigned_to_email VARCHAR,
    assigned_to_user_id UUID,
    evidence_count INTEGER,
    created_at TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE
) AS $$
BEGIN
    RETURN QUERY
    SELECT
        mt.id,
        mt.milestone_id,
        mt.contract_id,
        mt.title,
        mt.description,
        mt.status,
        mt.priority,
        mt.due_date,
        mt.budget_amount,
        mt.deliverables,
        mt.sop_protocol,
        mt.checklist_items,
        mt.vendor_items,
        mt.assigned_contacts,
        mt.declaration_accepted,
        mt.declaration_text,
        mt.assigned_to_email,
        mt.assigned_to_user_id,
        (SELECT COUNT(*) FROM public.task_evidence WHERE milestone_task_id = mt.id)::INTEGER,
        mt.created_at,
        mt.updated_at
    FROM public.milestone_tasks mt
    WHERE mt.id = p_task_id;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER;

GRANT ALL ON FUNCTION public.get_milestone_task_details(UUID) 
    TO authenticated, service_role;

-- ============================================================================
-- 8. IMPORTANT: Update field_verification table if needed
-- ============================================================================
-- Ensure field_verification has these columns for better tracking

ALTER TABLE public.field_verification ADD COLUMN IF NOT EXISTS milestone_task_id UUID REFERENCES public.milestone_tasks(id) ON DELETE SET NULL;
ALTER TABLE public.field_verification ADD COLUMN IF NOT EXISTS evidence_category VARCHAR(50);

CREATE INDEX IF NOT EXISTS idx_field_verification_milestone_task_id 
    ON public.field_verification(milestone_task_id);

-- ============================================================================
-- 9. COMMENTS FOR CLARITY
-- ============================================================================

COMMENT ON TABLE public.task_evidence IS 
'Stores evidence/proof of work uploaded for individual tasks in Projects page. Can optionally be shared to Contracts via field_verification.';

COMMENT ON COLUMN public.task_evidence.shared_field_verification_id IS 
'References the field_verification record created when user shares this evidence to the Contracts page.';

COMMENT ON COLUMN public.task_evidence.file_url IS 
'URL to the file in B2 bucket. When shared, this same URL is referenced in field_verification to avoid duplication.';

COMMENT ON COLUMN public.milestone_tasks.checklist_items IS 
'JSON array of checklist items: [{id, label, is_completed, completed_at, deadline}]';

COMMENT ON COLUMN public.milestone_tasks.vendor_items IS 
'JSON array of vendor items being purchased: [{id, name, unit_cost, quantity, total, vendor_name, vendor_contact}]';

COMMENT ON COLUMN public.milestone_tasks.assigned_contacts IS 
'JSON array of responsible persons: [{id, name, email, phone, role}]';
