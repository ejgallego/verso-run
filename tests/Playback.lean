module
import all Init.Data.Queue
import all VersoLeanRun.Playback
import all VersoLeanRun.DisplaySession

open VersoLeanRun.Playback

-- Read the compressed queue as edits (some target) and Steps (none).
-- No equality or ordering on the targets is needed.
private def commands (q : Requests α) : List (Option α) :=
  List.replicate q.steps none ++
    (q.sealed.toArray.toList ++ q.last.toList).flatMap fun (target, steps) =>
      some target :: List.replicate steps none

theorem adjacent_edits (q : Requests α) (a b : α) :
    (q.edit a).edit b = q.edit b := by
  simp [Requests.edit]

theorem step_seals_target (q : Requests α) (a b : α) :
    commands (((q.edit a).step).edit b) = commands (q.edit a) ++ [none, some b] := by
  simp [commands, Requests.edit, Requests.step, Std.Queue.enqueue, Std.Queue.toArray]

theorem step_keeps_frame (s : State α) (d : VersoLeanRun.Display.Demand)
    (h : 0 < s.waiting.steps) :
    (update s (.present d)).2.publication = .swap := by
  simp [update, accept, finish, Nat.ne_of_gt h]

theorem disabled_step_is_inert (s : State α) (h : s.canStep = false) :
    (update s .step).1 = s ∧ (update s .step).2.effect = .keep := by
  simp [update, h, finish]

theorem busy_step (s : State α) (h : s.phase = .busy) (visible : s.hidden = false)
    (paused : s.playing = false) (step : s.demand = some .step) :
    s.canStep = s.display := by
  simp [State.canStep, h, visible, paused, step]
  cases s.display <;> rfl

private theorem schedule_preserves_behind (s : State α) : (schedule s).1.behind = s.behind := by
  simp [schedule]
  split <;> simp_all
  split <;> simp_all

theorem no_consecutive_skips (s : State α) (a b : VersoLeanRun.Display.Demand)
    (skip : (update s (.present a)).2.publication = .hold) :
    (update (update s (.present a)).1 (.present b)).2.publication = .swap := by
  simp [update, accept, finish] at skip
  have waiting : s.waiting.last.isSome = true := Option.isSome_iff_ne_none.mpr skip.1.1.2
  simp [update, accept, finish, skip, schedule_preserves_behind, waiting]

-- A new frame can change which controls are shown only when it replaces the old one.
theorem skipped_mode (s : State α) (d : VersoLeanRun.Display.Demand)
    (skip : (update s (.present d)).2.publication = .hold) :
    (update s (.present d)).2.toolbar.mode = s.toolbar.mode := by
  simp [update, accept, finish] at skip
  have parked : (Phase.parked == Phase.busy) = false := rfl
  simp [update, accept, finish, skip, schedule, parked]
  split <;> cases h : s.demand with
  | none => simp [State.toolbar, h]
  | some action => cases action <;> simp [State.toolbar, h]

theorem step_requires_playback (s : State α) (h : s.toolbar.canStep = true) :
    s.toolbar.mode = .playback := by
  simp [State.toolbar, State.canStep] at h
  have step := h.1.2
  have demand : s.demand = some .step := by
    generalize s.demand = d at step ⊢
    cases d with
    | none => contradiction
    | some d => cases d <;> first | rfl | contradiction
  simp [State.toolbar, demand]

-- Terminal errors and final frames cannot disappear behind an edit.
theorem terminal_visible (s : State α) :
    (update s (.present .error)).2.publication = .swap ∧
    (update s (.present .done)).2.publication = .swap := by
  have done : terminal .done = true := rfl
  have error : terminal .error = true := rfl
  simp [update, finish, accept, done, error]

theorem hiding_cancels_resume (s : State α) :
    (update s (.suspend true)).1.resume = false := by
  simp [update, finish, schedule]
  split <;> simp_all

theorem visibility_published_with_host (s : State α) (hidden : Bool) :
    (update s (.suspend hidden)).2.publication = .hold := by
  simp [update, finish]

theorem stale_tick (s : State α) (id : Nat) (h : id ≠ s.stamp) :
    (update s (.tick id)).1 = s ∧ (update s (.tick id)).2.effect = .keep := by
  simp [update, finish, Ne.symm h]

private def run (initial : State (Array UInt32)) (events : List (Event (Array UInt32))) :
    List (Effect (Array UInt32)) := Id.run do
  let mut s := initial
  let mut effects := []
  for event in events do
    let (next, decision) := update s event
    if decision.effect != .keep then effects := decision.effect :: effects
    s := next
  return effects.reverse

theorem paused_start (s : State α) (h : s.playing = false) :
    (update s .start).1 = s ∧ (update s .start).2.effect = .keep := by
  simp [update, finish, h]

#guard run {} [.present .step, .toggle, .toggle, .start] == [.cancel, .start, .cancel]
#guard run {} [.present .step, .toggle, .suspend true, .start] == [.cancel, .start, .cancel]
#guard run {} [.present .step, .toggle, .edit #[9], .start, .tick 1] ==
  [.cancel, .start, .arm 1 0, .dispatch #[9]]
-- The edit after Step may coalesce. The edit before Step cannot.
#guard run {} [.present .step, .toggle, .start, .edit #[1], .step, .edit #[2], .edit #[3],
    .present .idle, .tick 1, .present .step, .tick 2, .present .step, .tick 3] ==
  [.cancel, .start, .advance, .arm 1 0, .dispatch #[1], .arm 2 0, .advance, .arm 3 0, .dispatch #[3]]
#guard run {} [.present .step, .toggle, .start, .restart, .present .step, .published, .start, .published] ==
  [.cancel, .start, .advance, .cancel, .cancel, .start, .advance]
#guard run { display := false } [.present .step, .step, .step, .present .step, .step] ==
  [.cancel, .advance, .cancel, .advance]
#guard run {} [.present .step, .toggle, .start, .edit #[10], .present .done, .edit #[11], .tick 1] ==
  [.cancel, .start, .advance, .cancel]
