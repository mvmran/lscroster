import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { PlainError } from '@/lib/undo'
import { putBackRow, useUndoableRemove } from '@/lib/use-undoable-remove'
import { fullName } from '@/features/people/person-utils'
import { normalizePair } from '@/features/scheduling/scheduling-utils'
import type {
  ConditionalRule,
  EffectiveMinimum,
  RuleAttribute,
  RuleCondition,
  RuleEffect,
} from '@/features/scheduling/conditional-rules'
import type { Tables, TablesInsert, TablesUpdate } from '@/types/database'

// Data layer for scheduling rules (issue #32, phase 1). One-off unavailability
// stays in `blockout_dates` (see use-blockouts); everything else is here.

export type PersonSchedulingPrefs = Tables<'person_scheduling_prefs'>
export type RecurringUnavailability = Tables<'person_recurring_unavailability'>
export type PersonPairing = Tables<'person_pairings'>
type PairedName = { first_name: string; last_name: string } | null
/** A pairing with both people's names, so it can be listed without the directory. */
export type NamedPersonPairing = PersonPairing & { a: PairedName; b: PairedName }

export const schedulingRuleKeys = {
  prefs: (personId: string) => ['scheduling-prefs', personId] as const,
  recurring: (personId: string) => ['recurring-unavailability', personId] as const,
  pairings: (personId: string) => ['person-pairings', personId] as const,
  allPrefs: ['scheduling-prefs-all'] as const,
  allRecurring: ['recurring-unavailability-all'] as const,
  allPairings: ['person-pairings-all'] as const,
  rosteredDates: ['rostered-dates'] as const,
  allPlanMinCounts: ['plan-min-counts-all'] as const,
  conditionalRules: ['conditional-rules'] as const,
  planRuleMutes: ['plan-rule-mutes'] as const,
}

export type PlanPositionMinCount = Tables<'plan_position_min_counts'>

// --- per-plan minimum-required overrides (issue #110) ------------------------
// The "Min required" steppers store an override here per (plan, position); the
// validator/engine fall back to `positions.min_count` when no row exists. One
// small whole-table read powers validation for every plan in the matrix.

export function useAllPlanMinCounts() {
  return useQuery({
    queryKey: schedulingRuleKeys.allPlanMinCounts,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('plan_position_min_counts')
        .select('plan_id, position_id, min_count')
      if (error) throw new Error(error.message)
      return data as Pick<PlanPositionMinCount, 'plan_id' | 'position_id' | 'min_count'>[]
    },
    staleTime: 60 * 1000,
  })
}

/**
 * Set (or clear) a per-plan minimum for one position. Upserts on
 * (plan_id, position_id); optimistically patches the shared all-overrides cache
 * so the stepper value and the understaffed badge update instantly.
 */
export function useSetPlanMinCount() {
  const queryClient = useQueryClient()
  type Vars = { planId: string; positionId: string; minCount: number }
  return useMutation({
    mutationFn: async ({ planId, positionId, minCount }: Vars) => {
      const { error } = await supabase
        .from('plan_position_min_counts')
        .upsert(
          { plan_id: planId, position_id: positionId, min_count: minCount },
          { onConflict: 'plan_id,position_id' },
        )
      if (error) throw new Error(error.message)
    },
    onMutate: async ({ planId, positionId, minCount }: Vars) => {
      await queryClient.cancelQueries({ queryKey: schedulingRuleKeys.allPlanMinCounts })
      const previous = queryClient.getQueryData<
        Pick<PlanPositionMinCount, 'plan_id' | 'position_id' | 'min_count'>[]
      >(schedulingRuleKeys.allPlanMinCounts)
      queryClient.setQueryData<
        Pick<PlanPositionMinCount, 'plan_id' | 'position_id' | 'min_count'>[]
      >(schedulingRuleKeys.allPlanMinCounts, (rows) => {
        const next = (rows ?? []).filter(
          (r) => !(r.plan_id === planId && r.position_id === positionId),
        )
        next.push({ plan_id: planId, position_id: positionId, min_count: minCount })
        return next
      })
      return { previous }
    },
    onError: (_e, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(schedulingRuleKeys.allPlanMinCounts, context.previous)
      }
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: schedulingRuleKeys.allPlanMinCounts }),
  })
}

/**
 * The "Min" stepper's value and setter, shared by the plan page and the Matrix
 * so they always show the same number. A manual override wins; otherwise a
 * fired conditional rule's minimum (issue #113); otherwise the team default.
 * Stepping writes an override, which then wins over the rule for this plan — so
 * until the overrides, rules and mutes are in, `ready` is false and nothing is
 * written: the number showing would be the team default, and a step from it
 * would replace the real one. That includes one that failed to load (`failed`),
 * which the validator carries on without.
 */
export function usePlanMinStepper(
  planId: string,
  position: { id: string; min_count: number },
  effective: EffectiveMinimum | undefined,
  loading: boolean,
) {
  const overridesQuery = useAllPlanMinCounts()
  const rulesQuery = useAllConditionalRules()
  const mutesQuery = useAllPlanRuleMutes()
  const overrides = overridesQuery.data
  const setMin = useSetPlanMinCount()
  const override = overrides?.find(
    (o) => o.plan_id === planId && o.position_id === position.id,
  )?.min_count
  const missing = [overridesQuery, rulesQuery, mutesQuery].filter((q) => !q.data)
  const ready = !loading && missing.length === 0
  // Counted, not `isError`: opening the Matrix's menu retries a failed load, which
  // clears the error until the retry fails too.
  const failed = missing.some((q) => q.errorUpdateCount > 0)
  const ruleSet = override == null && effective?.source === 'rule' ? effective : null
  const value = override ?? ruleSet?.min ?? position.min_count

  function set(next: number, onError: (error: Error) => void) {
    if (!ready || next < 0 || next > 99 || next === value) return
    setMin.mutate({ planId, positionId: position.id, minCount: next }, { onError })
  }

  return { value, ruleSet, set, ready, failed, isPending: setMin.isPending }
}

/** A person's non-declined assignment date for workload/cadence checks. */
export interface RosteredDate {
  person_id: string
  plan_id: string
  plans: { date: string; service_type_id: string } | null
}

// --- per-person preferences --------------------------------------------------

export function usePersonPrefs(personId: string | undefined) {
  return useQuery({
    queryKey: schedulingRuleKeys.prefs(personId ?? ''),
    enabled: !!personId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('person_scheduling_prefs')
        .select('*')
        .eq('person_id', personId!)
        .maybeSingle()
      if (error) throw new Error(error.message)
      return data as PersonSchedulingPrefs | null
    },
  })
}

export function useUpsertPersonPrefs(personId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (
      values: Omit<TablesInsert<'person_scheduling_prefs'>, 'person_id'>,
    ) => {
      const { data, error } = await supabase
        .from('person_scheduling_prefs')
        .upsert({ ...values, person_id: personId }, { onConflict: 'person_id' })
        .select()
        .single()
      if (error) throw new Error(error.message)
      return data as PersonSchedulingPrefs
    },
    // The whole-table key feeds the validator and the auto-scheduler.
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: schedulingRuleKeys.prefs(personId) })
      queryClient.invalidateQueries({ queryKey: schedulingRuleKeys.allPrefs })
    },
  })
}

// --- recurring unavailability ------------------------------------------------

export function useRecurringUnavailability(personId: string | undefined) {
  return useQuery({
    queryKey: schedulingRuleKeys.recurring(personId ?? ''),
    enabled: !!personId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('person_recurring_unavailability')
        .select('*')
        .eq('person_id', personId!)
        .order('weekday')
      if (error) throw new Error(error.message)
      return data as RecurringUnavailability[]
    },
  })
}

export function useRecurringUnavailabilityMutations(personId: string) {
  const queryClient = useQueryClient()
  // Waited for, so Add stays off until the list it checks for repeats is current.
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: schedulingRuleKeys.allRecurring })
    return queryClient.invalidateQueries({
      queryKey: schedulingRuleKeys.recurring(personId),
    })
  }
  const add = useMutation({
    mutationFn: async (
      values: Omit<TablesInsert<'person_recurring_unavailability'>, 'person_id'>,
    ) => {
      const { error } = await supabase
        .from('person_recurring_unavailability')
        .insert({ ...values, person_id: personId })
      if (error) throw new Error(error.message)
    },
    onSuccess: invalidate,
  })
  const remove = useUndoableRemove({
    table: 'person_recurring_unavailability',
    keys: [schedulingRuleKeys.recurring(personId), schedulingRuleKeys.allRecurring],
    putBack: async (row) => {
      const { data, error } = await supabase
        .from('person_recurring_unavailability')
        .select('week_of_month')
        .eq('person_id', row.person_id)
        .eq('weekday', row.weekday)
      if (error) throw new Error(error.message)
      // Added again since it was removed: it is back already.
      if (data.some((r) => r.week_of_month === row.week_of_month)) return
      await putBackRow('person_recurring_unavailability', row)
    },
  })
  return { add, remove }
}

// --- prefer / avoid / together pairings --------------------------------------

export function usePersonPairings(personId: string | undefined) {
  return useQuery({
    queryKey: schedulingRuleKeys.pairings(personId ?? ''),
    enabled: !!personId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('person_pairings')
        .select(
          '*, a:people!person_pairings_person_a_fkey(first_name, last_name), ' +
            'b:people!person_pairings_person_b_fkey(first_name, last_name)',
        )
        .or(`person_a.eq.${personId},person_b.eq.${personId}`)
      if (error) throw new Error(error.message)
      return data as unknown as NamedPersonPairing[]
    },
  })
}

export function usePairingMutations(personId: string) {
  const queryClient = useQueryClient()
  // A pairing touches two people; refresh both their views.
  const invalidate = (otherId: string) => {
    queryClient.invalidateQueries({ queryKey: schedulingRuleKeys.pairings(personId) })
    queryClient.invalidateQueries({ queryKey: schedulingRuleKeys.pairings(otherId) })
    queryClient.invalidateQueries({ queryKey: schedulingRuleKeys.allPairings })
  }
  const add = useMutation({
    mutationFn: async ({
      otherId,
      kind,
      strength,
    }: {
      otherId: string
      kind: PersonPairing['kind']
      strength: PersonPairing['strength']
    }) => {
      const [person_a, person_b] = normalizePair(personId, otherId)
      const { error } = await supabase
        .from('person_pairings')
        .insert({ person_a, person_b, kind, strength })
      if (error) {
        throw new Error(
          error.code === '23505'
            ? 'That pairing already exists'
            : error.message,
        )
      }
      return otherId
    },
    onSuccess: invalidate,
  })
  const remove = useUndoableRemove({
    table: 'person_pairings',
    // Every person's list: the other one's shows it too.
    keys: [['person-pairings'], schedulingRuleKeys.allPairings],
    // The same pair may have been added again with Strict off; Undo means the
    // one that was removed, so it takes that one's place.
    putBack: async (row) => {
      const { error } = await supabase
        .from('person_pairings')
        .upsert(row, { onConflict: 'person_a,person_b,kind' })
      if (error?.code === '23503') throw new PlainError('One of them has since been deleted.')
      if (error) throw new Error(error.message)
    },
  })
  return { add, remove }
}

// Position requirements (min/max/requires_level/fill_priority) are plain
// `positions` columns — edit them through the existing usePositionMutations
// `update` mutation, which already accepts a TablesUpdate<'positions'>.
export type PositionRequirements = Pick<
  TablesUpdate<'positions'>,
  'min_count' | 'max_count' | 'requires_level' | 'fill_priority'
>

// --- whole-table reads for the validator (issue #34, P2) ---------------------
// These power validateService, which needs rules for *everyone* on a plan.
// Small tables (one-ish row per person), cached together; far simpler than
// re-fetching per assigned person as a roster is edited.

export function useAllPersonPrefs() {
  return useQuery({
    queryKey: schedulingRuleKeys.allPrefs,
    queryFn: async () => {
      const { data, error } = await supabase.from('person_scheduling_prefs').select('*')
      if (error) throw new Error(error.message)
      return data as PersonSchedulingPrefs[]
    },
    staleTime: 60 * 1000,
  })
}

export function useAllRecurringUnavailability() {
  return useQuery({
    queryKey: schedulingRuleKeys.allRecurring,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('person_recurring_unavailability')
        .select('*')
      if (error) throw new Error(error.message)
      return data as RecurringUnavailability[]
    },
    staleTime: 60 * 1000,
  })
}

export function useAllPairings() {
  return useQuery({
    queryKey: schedulingRuleKeys.allPairings,
    queryFn: async () => {
      const { data, error } = await supabase.from('person_pairings').select('*')
      if (error) throw new Error(error.message)
      return data as PersonPairing[]
    },
    staleTime: 60 * 1000,
  })
}

/** One audit row for a rule violation a coordinator chose to publish past (#34). */
export interface PublishOverrideInput {
  rule_code: string
  severity: 'error' | 'warning'
  message: string
  reason: string | null
}

/**
 * Record the rule violations a coordinator overrode when publishing a plan. Each
 * becomes a `publish_overrides` row (`overridden_by` defaults to the current
 * person in the DB). The publish gate calls this before flipping the status.
 */
export function useRecordPublishOverrides(planId: string) {
  return useMutation({
    mutationFn: async (rows: PublishOverrideInput[]) => {
      if (rows.length === 0) return
      const { error } = await supabase
        .from('publish_overrides')
        .insert(rows.map((r) => ({ ...r, plan_id: planId })))
      if (error) throw new Error(error.message)
    },
  })
}

/**
 * Every non-declined assignment with its plan's date + service type — the
 * history the validator reads for cadence / per-month / consecutive checks.
 * Invalidated alongside the per-plan assignment lists (see use-assignments).
 */
export function useRosteredDates() {
  return useQuery({
    queryKey: schedulingRuleKeys.rosteredDates,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('plan_assignments')
        .select('person_id, plan_id, plans!inner(date, service_type_id)')
        .neq('status', 'declined')
      if (error) throw new Error(error.message)
      return data as unknown as RosteredDate[]
    },
    staleTime: 60 * 1000,
  })
}

// --- conditional relationship rules (issue #113) ------------------------------
// Rule definitions + per-plan mutes. Storage rows are mapped to the engine's
// ConditionalRule shape here so the resolver/validator never see snake_case.

/** The name/status slice of a person a rule references (for display + warnings). */
export interface RulePersonRef {
  id: string
  first_name: string
  last_name: string
  status: Tables<'people'>['status']
}

export type ConditionalRuleRow = Tables<'conditional_rules'> & {
  trigger_person: RulePersonRef | null
  conditional_rule_effects: (Tables<'conditional_rule_effects'> & {
    required_person: RulePersonRef | null
  })[]
}

function rowCondition(row: ConditionalRuleRow): RuleCondition {
  switch (row.trigger_attribute) {
    case 'person':
      return {
        kind: 'person',
        personId: row.trigger_person_id,
        personName: row.trigger_person ? fullName(row.trigger_person) : undefined,
      }
    case 'any':
      return { kind: 'any' }
    default:
      return {
        kind: 'attribute',
        attribute: row.trigger_attribute as RuleAttribute,
        value: row.trigger_value ?? '',
      }
  }
}

function rowEffect(e: ConditionalRuleRow['conditional_rule_effects'][number]): RuleEffect {
  switch (e.effect_kind) {
    case 'person':
      return {
        kind: 'person',
        targetPositionId: e.target_position_id,
        personId: e.required_person_id,
        personName: e.required_person ? fullName(e.required_person) : undefined,
      }
    case 'same_person':
      return { kind: 'same-person', targetPositionId: e.target_position_id }
    default:
      return {
        kind: 'count',
        targetPositionId: e.target_position_id,
        minCount: e.min_count ?? 0,
      }
  }
}

export function toConditionalRule(row: ConditionalRuleRow): ConditionalRule {
  return {
    id: row.id,
    name: row.name,
    serviceTypeId: row.service_type_id,
    triggerPositionId: row.trigger_position_id,
    condition: rowCondition(row),
    strength: row.strength,
    enabled: row.enabled,
    effects: row.conditional_rule_effects.map(rowEffect),
  }
}

export function useAllConditionalRules() {
  return useQuery({
    queryKey: schedulingRuleKeys.conditionalRules,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('conditional_rules')
        .select(
          '*, trigger_person:people!conditional_rules_trigger_person_id_fkey(id, first_name, last_name, status), ' +
            'conditional_rule_effects(*, required_person:people!conditional_rule_effects_required_person_id_fkey(id, first_name, last_name, status))',
        )
        .order('created_at')
      if (error) throw new Error(error.message)
      return data as unknown as ConditionalRuleRow[]
    },
    staleTime: 60 * 1000,
  })
}

export function useAllPlanRuleMutes() {
  return useQuery({
    queryKey: schedulingRuleKeys.planRuleMutes,
    queryFn: async () => {
      const { data, error } = await supabase.from('plan_rule_mutes').select('plan_id, rule_id')
      if (error) throw new Error(error.message)
      return data as Pick<Tables<'plan_rule_mutes'>, 'plan_id' | 'rule_id'>[]
    },
    staleTime: 60 * 1000,
  })
}

export interface SaveConditionalRuleVars {
  id?: string
  name: string
  serviceTypeId: string | null
  triggerPositionId: string
  condition: RuleCondition
  strength: 'hard' | 'soft'
  enabled: boolean
  effects: RuleEffect[]
}

/**
 * Create or update a rule; effects are replaced wholesale (they're tiny). One
 * transaction (`save_conditional_rule`, 0065): a failed effect leaves the rule
 * as it was, never enabled with no effects or half-created.
 */
export function useSaveConditionalRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (vars: SaveConditionalRuleVars) => {
      const c = vars.condition
      const rule: TablesUpdate<'conditional_rules'> = {
        name: vars.name,
        service_type_id: vars.serviceTypeId,
        trigger_position_id: vars.triggerPositionId,
        trigger_attribute: c.kind === 'attribute' ? c.attribute : c.kind,
        trigger_value: c.kind === 'attribute' ? c.value : null,
        trigger_person_id: c.kind === 'person' ? c.personId : null,
        strength: vars.strength,
        enabled: vars.enabled,
      }
      const effects: Omit<TablesInsert<'conditional_rule_effects'>, 'rule_id'>[] =
        vars.effects.map((e) => ({
          target_position_id: e.targetPositionId,
          effect_kind: e.kind === 'same-person' ? 'same_person' : e.kind,
          min_count: e.kind === 'count' ? e.minCount : null,
          required_person_id: e.kind === 'person' ? e.personId : null,
        }))
      const { error } = await supabase.rpc('save_conditional_rule', {
        p_rule: rule,
        p_effects: effects,
        ...(vars.id ? { p_rule_id: vars.id } : {}),
      })
      if (error) throw new Error(error.message)
    },
    // Settled, not success: a rule that went away under us should vanish here.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: schedulingRuleKeys.conditionalRules }),
  })
}

export function useSetRuleEnabled() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ ruleId, enabled }: { ruleId: string; enabled: boolean }) => {
      const { error } = await supabase
        .from('conditional_rules')
        .update({ enabled })
        .eq('id', ruleId)
      if (error) throw new Error(error.message)
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: schedulingRuleKeys.conditionalRules }),
  })
}

export function useDeleteConditionalRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (ruleId: string) => {
      const { error } = await supabase.from('conditional_rules').delete().eq('id', ruleId)
      if (error) throw new Error(error.message)
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: schedulingRuleKeys.conditionalRules }),
  })
}

/** Mute (or unmute) one rule on one plan. */
export function useSetPlanRuleMute() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ planId, ruleId, muted }: { planId: string; ruleId: string; muted: boolean }) => {
      if (muted) {
        const { error } = await supabase
          .from('plan_rule_mutes')
          .upsert({ plan_id: planId, rule_id: ruleId }, { onConflict: 'plan_id,rule_id' })
        if (error) throw new Error(error.message)
      } else {
        const { error } = await supabase
          .from('plan_rule_mutes')
          .delete()
          .eq('plan_id', planId)
          .eq('rule_id', ruleId)
        if (error) throw new Error(error.message)
      }
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: schedulingRuleKeys.planRuleMutes }),
  })
}
