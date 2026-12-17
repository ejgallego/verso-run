module
public import LeanRunGate.Curve
public meta import Vir.Attributes
public section

open VersoLeanRun LeanRunGate.Curve

@[vir_export]
def Curve.start (target : Frequencies UInt32) :
    Lean.Vir.RuntimeM (Display.Session (Frequencies UInt32) CanvasView) :=
  (model 0 target).start Event.tune
