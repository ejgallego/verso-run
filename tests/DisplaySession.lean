import VersoLeanRun.Views

open VersoLeanRun

namespace VersoLeanRun.Test.DisplaySession

private structure RefinerState where
  current : Int := 0
  target : Int := 0
  stopped : Bool := false
  error : Option String := none

private inductive RefinerInput where
  | retarget (target : Int)
  | stop
  | fail (msg : String)

private inductive RefinerEvent where
  | input (cmd : RefinerInput)
  | tick (delta : Int)

private def refiner : Display RefinerState RefinerEvent Int where
  initial := {}
  update s
    | .input (.retarget t) => { s with target := t }
    | .input .stop => { s with stopped := true }
    | .input (.fail msg) => { s with error := some msg }
    | .tick d => { s with current := s.current + d }
  observe s :=
    { label := s!"{s.current}/{s.target}"
      content := s.current
      error := s.error }
  next s :=
    if s.stopped then .done
    else if s.current < s.target then .refine (.tick 1)
    else if s.current > s.target then .refine (.tick (-1))
    else .idle

private def check (output : Display.Output Int) (value : Int) (demand : Display.Demand)
    (error : Option String := none) : IO Unit := do
  unless output.frame.content == value && output.demand == demand && output.frame.error == error do
    throw <| IO.userError s!"unexpected frame {output.frame.label} ({repr output.demand})"

#eval show IO Unit from do
  let a ← Lean.Vir.RuntimeM.run (refiner.start RefinerEvent.input)
  let b ← Lean.Vir.RuntimeM.run (refiner.start RefinerEvent.input)
  check a.initial 0 .idle
  check (← Lean.Vir.RuntimeM.run a.advance) 0 .idle
  check (← Lean.Vir.RuntimeM.run (a.dispatch (.retarget 4))) 0 .refine
  check (← Lean.Vir.RuntimeM.run a.advance) 1 .refine
  check (← Lean.Vir.RuntimeM.run (a.dispatch (.retarget (-1)))) 1 .refine
  check (← Lean.Vir.RuntimeM.run a.advance) 0 .refine
  check (← Lean.Vir.RuntimeM.run a.advance) (-1) .idle
  check (← Lean.Vir.RuntimeM.run (b.dispatch (.retarget 3))) 0 .refine
  check (← Lean.Vir.RuntimeM.run (a.dispatch .stop)) (-1) .done
  check (← Lean.Vir.RuntimeM.run (a.dispatch (.retarget 2))) (-1) .done
  check (← Lean.Vir.RuntimeM.run a.advance) (-1) .done
  check (← Lean.Vir.RuntimeM.run b.advance) 1 .refine
  check (← Lean.Vir.RuntimeM.run (b.dispatch (.fail "boom"))) 1 .error (some "boom")
  check (← Lean.Vir.RuntimeM.run b.advance) 1 .error (some "boom")
  check (← Lean.Vir.RuntimeM.run (b.dispatch .stop)) 1 .error (some "boom")

end VersoLeanRun.Test.DisplaySession
