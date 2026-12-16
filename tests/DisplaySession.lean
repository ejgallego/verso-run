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

-- A starting value outside the range is clamped before Lean or the browser sees it.
private def echo : Display Nat Nat Lean.Html where
  initial := 0
  update _ n := n
  observe n := { label := toString n, content := .text (toString n) }
  next _ := .idle

-- Both author-facing types must support do notation, including bind and return.
private def htmlSlider : Lean.Vir.RuntimeM (DisplayView Lean.Html) := do
  let view ← echo.slider { label := "N", min := 2, max := 5, value := 9 } id
  return view

-- The raw state is terminal. Applying the initial event twice would also
-- change the observed sum, so this checks both order and multiplicity.
private def canvasSlider : Lean.Vir.RuntimeM (DisplayView CanvasView) := do
  let model : Display Nat Nat CanvasView := {
    initial := 0
    update := Nat.add
    observe := fun n => { label := toString n, content := CanvasView.ofCommands 1 1 #[] }
    next := fun n => if n == 0 then .done else .idle }
  let view ← model.slider { label := "N", max := 5, value := 9 } id
  return view

-- A proposed step waits for an explicit advance; an input replaces it.
private def stepper : Display Int Int Int where
  initial := 0
  update n d := n + d
  observe n := { label := toString n, content := n }
  next n := if n < 2 then .step 1 else .done

#eval show IO Unit from do
  let canvas ← Lean.Vir.RuntimeM.run canvasSlider
  unless canvas.session.initial.frame.label == "5" && canvas.session.initial.demand == .idle do
    throw <| IO.userError "the initial event must apply once before terminal detection"
  let high ← Lean.Vir.RuntimeM.run htmlSlider
  unless (high.controls[0]?.map (·.value)) == some 5 && high.session.initial.frame.label == "5" do
    throw <| IO.userError "starting value above the range was not clamped"
  let low ← Lean.Vir.RuntimeM.run (echo.slider { label := "N", min := 2, max := 5, value := 0 } id)
  unless (low.controls[0]?.map (·.value)) == some 2 && low.session.initial.frame.label == "2" do
    throw <| IO.userError "starting value below the range was not clamped"
  let past ← Lean.Vir.RuntimeM.run (high.session.dispatch #[40])
  unless past.frame.label == "5" do throw <| IO.userError "slider event was not clamped"
  let s ← Lean.Vir.RuntimeM.run (stepper.start id)
  check s.initial 0 .step
  check (← Lean.Vir.RuntimeM.run s.advance) 1 .step
  check (← Lean.Vir.RuntimeM.run (s.dispatch 5)) 6 .done
  check (← Lean.Vir.RuntimeM.run s.advance) 6 .done

private structure Pair (α : Type) where
  tens : α
  ones : α

private def digits : Pair Display.Slider :=
  { ones := .range "Ones" 0 2 9, tens := .range "Tens" 1 4 5 }

#eval show IO Unit from do
  let view ← Lean.Vir.RuntimeM.run (echo.controls digits fun d => 10 * d.tens.toNat + d.ones.toNat)
  unless view.controls.map (·.label) == #["Tens", "Ones"] && view.session.initial.frame.label == "42" do
    throw <| IO.userError "the initial target must follow field declaration order"
  for invalid in [#[1], #[1, 2, 3]] do
    let result ← (Lean.Vir.RuntimeM.run (view.session.dispatch invalid)).toBaseIO
    unless result matches .error _ do throw <| IO.userError "incomplete or excess target accepted"
  let next ← Lean.Vir.RuntimeM.run (view.session.dispatch #[0, 100])
  unless next.frame.label == "19" do throw <| IO.userError "expected independent field bounds"

-- A bad declaration should name the field before generating any projections.
private structure Mixed (α : Type) where
  ok : α
  other : UInt32

private structure Nested (α : Type) where
  inner : Pair α

/-- error: expected a control record parameterized by the field type -/
#guard_msgs in
example : Display.Layout Option := by derive_display_layout

private structure EmptyControls (α : Type) where

/-- error: control field 'other' must have the record's type parameter as its type -/
#guard_msgs in
example : Display.Layout Mixed := by derive_display_layout

/-- error: control field 'inner' must have the record's type parameter as its type -/
#guard_msgs in
example : Display.Layout Nested := by derive_display_layout

/-- error: expected a nonempty control record -/
#guard_msgs in
example : Display.Layout EmptyControls := by derive_display_layout

example : Display.Slider.hasLabel "  μ " = true := by decide
example : Display.Slider.hasLabel " \t\n\u00a0\u3000" = false := by decide

#eval show IO Unit from do
  for bad in [{ digits.ones with label := "   " }, { digits.ones with max := 0 }] do
    let settings := { digits with ones := bad }
    let result ← (Lean.Vir.RuntimeM.run (echo.controls settings fun d => d.ones.toNat)).toBaseIO
    let .error e := result | throw <| IO.userError "invalid second control accepted"
    unless e.toString.contains "Slider 2" do throw e

end VersoLeanRun.Test.DisplaySession

-- The constructor must still resolve to the original record inside another namespace.
namespace LayoutTest
structure Axes (α : Type) where x : α
abbrev Alias := Axes
example : Display.Layout Alias := by derive_display_layout
example : Display.Layout (fun α => Axes α) := by derive_display_layout

namespace Inner
structure LayoutTest.Axes (α : Type) where y : α
example : Display.Layout _root_.LayoutTest.Axes := by derive_display_layout
end Inner
end LayoutTest

example {F : Type → Type} (layout : Display.Layout F) : 0 < layout.size :=
  layout.nonempty
