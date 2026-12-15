module
public import VersoLeanRun.Views
public meta import Vir.Attributes
public section
open VersoLeanRun
namespace ClientFixture

def machine (seed : UInt64) : Automaton UInt64 :=
  { initial := seed, step := (· + 1) }

@[vir_export]
def trace (seed : UInt64) : SequenceView :=
  -- Exercise typed refinement and early completion in the compiled worker.
  let counter : Display (Nat × UInt64) UInt64 UInt64 := {
    initial := (0, seed)
    update := fun s amount => (s.1 + 1, s.2 + amount)
    observe := fun s => { label := toString s.1, content := s.2 }
    next := fun s => if s.1 < 3 then .refine 1 else .done }
  (counter.record 8).view

@[vir_export]
def start (seed : UInt64) : Lean.Vir.RuntimeM AutomatonSession :=
  (machine seed).view

@[vir_export]
def render (frame : Frame) : String := frame.content.render

end ClientFixture
