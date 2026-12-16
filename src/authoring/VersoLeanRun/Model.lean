/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import Lean.Data.Json.FromToJson
public section
open Lean

namespace VersoLeanRun

inductive ScalarKind where
  | string | nat | bool | uint64
  deriving BEq, Repr

def ScalarKind.all : Array ScalarKind :=
  #[.string, .nat, .bool, .uint64]

inductive StringInputMode where
  | line | multiline
  deriving BEq, Repr

inductive InputKind where
  | string (mode : StringInputMode)
  | nat | bool | uint64
  deriving BEq, Repr

inductive DisplayContent where
  | html | canvas
  deriving BEq, Repr

/-- Presentation is independent of the concrete input control. Plain text retains
the input's scalar type; rendered results use their own transport contract. -/
inductive PresentationKind where
  | text | html | sequence | automaton | canvas | scene3d
  | display (frame : DisplayContent)
  | custom (resultType : String)
  deriving BEq, Repr

structure FormKind where
  input : InputKind
  presentation : PresentationKind := .text
  deriving BEq, Repr

/-- Compare only the compiled call contract (scalar input type and result presentation),
ignoring placement-only input modes such as single-line vs multiline text controls. -/
def FormKind.sameContract (a b : FormKind) : Bool :=
  let scalarOf : InputKind → ScalarKind
    | .string _ => .string
    | .nat => .nat
    | .bool => .bool
    | .uint64 => .uint64
  scalarOf a.input == scalarOf b.input && a.presentation == b.presentation

instance : ToJson InputKind where
  toJson
    | .string .line => .mkObj [("kind", .str "string"), ("multiline", .bool false)]
    | .string .multiline => .mkObj [("kind", .str "string"), ("multiline", .bool true)]
    | .nat => .mkObj [("kind", .str "nat")]
    | .bool => .mkObj [("kind", .str "bool")]
    | .uint64 => .mkObj [("kind", .str "uint64")]

instance : FromJson InputKind where
  fromJson? json := do
    let .obj fields := json | throw "Invalid Lean Run input kind"
    match ← json.getObjValAs? String "kind" with
    | "string" =>
      unless fields.size == 2 do throw "Invalid Lean Run string input kind"
      let multiline ← json.getObjValAs? Bool "multiline"
      return .string (if multiline then .multiline else .line)
    | "nat" =>
      unless fields.size == 1 do throw "Invalid Lean Run nat input kind"
      return .nat
    | "bool" =>
      unless fields.size == 1 do throw "Invalid Lean Run bool input kind"
      return .bool
    | "uint64" =>
      unless fields.size == 1 do throw "Invalid Lean Run uint64 input kind"
      return .uint64
    | tag => throw s!"Unsupported Lean Run input kind '{tag}'"

instance : ToJson PresentationKind where
  toJson
    | .text => .mkObj [("kind", .str "text")]
    | .html => .mkObj [("kind", .str "html")]
    | .sequence => .mkObj [("kind", .str "sequence")]
    | .automaton => .mkObj [("kind", .str "automaton")]
    | .display frame => .mkObj [("kind", .str "display"),
      ("frame", .str (match frame with | .html => "html" | .canvas => "canvas"))]
    | .canvas => .mkObj [("kind", .str "canvas")]
    | .scene3d => .mkObj [("kind", .str "scene3d")]
    | .custom resultType => .mkObj [("kind", .str "custom"), ("resultType", .str resultType)]

instance : FromJson PresentationKind where
  fromJson? json := do
    let .obj fields := json | throw "Invalid Lean Run presentation kind"
    match ← json.getObjValAs? String "kind" with
    | "text" =>
      unless fields.size == 1 do throw "Invalid Lean Run text presentation kind"
      return .text
    | "html" =>
      unless fields.size == 1 do throw "Invalid Lean Run html presentation kind"
      return .html
    | "sequence" =>
      unless fields.size == 1 do throw "Invalid Lean Run sequence presentation kind"
      return .sequence
    | "automaton" =>
      unless fields.size == 1 do throw "Invalid Lean Run automaton presentation kind"
      return .automaton
    | "display" =>
      unless fields.size == 2 do throw "Invalid Lean Run display presentation kind"
      match ← json.getObjValAs? String "frame" with
      | "html" => return .display .html
      | "canvas" => return .display .canvas
      | _ => throw "Invalid Lean Run display frame"
    | "canvas" =>
      unless fields.size == 1 do throw "Invalid Lean Run canvas presentation kind"
      return .canvas
    | "scene3d" =>
      unless fields.size == 1 do throw "Invalid Lean Run scene3d presentation kind"
      return .scene3d
    | "custom" =>
      unless fields.size == 2 do throw "Invalid Lean Run custom presentation kind"
      let resultType ← json.getObjValAs? String "resultType"
      if resultType.isEmpty then throw "Empty Lean Run custom result type"
      return .custom resultType
    | tag => throw s!"Unsupported Lean Run presentation kind '{tag}'"

instance : ToJson FormKind where
  toJson form := .mkObj [
    ("input", toJson form.input),
    ("presentation", toJson form.presentation)]

/-- Accept the exact structured form object `{"input": ..., "presentation": ...}`.
Reject unknown options and legacy flat tags at the native metadata boundary. -/
instance : FromJson FormKind where
  fromJson? json := do
    let .obj fields := json | throw "Unsupported Lean Run form"
    unless fields.size == 2 do throw "Unsupported Lean Run form"
    let input ← json.getObjValAs? InputKind "input"
    let presentation ← json.getObjValAs? PresentationKind "presentation"
    return { input, presentation }

def InputKind.scalar : InputKind → ScalarKind
  | .nat => .nat
  | .bool => .bool
  | .uint64 => .uint64
  | .string _ => .string

def FormKind.scalar (form : FormKind) : ScalarKind := form.input.scalar

def FormKind.multiline (form : FormKind) : Bool :=
  form.input == .string .multiline

def FormKind.isHtml (form : FormKind) : Bool := form.presentation == .html

def FormKind.isSequence (form : FormKind) : Bool := form.presentation == .sequence

def PresentationKind.isLive : PresentationKind → Bool
  | .automaton | .display _ => true
  | _ => false

def FormKind.isLive (form : FormKind) : Bool := form.presentation.isLive

def FormKind.isCanvas (form : FormKind) : Bool := form.presentation == .canvas

def FormKind.isScene3D (form : FormKind) : Bool := form.presentation == .scene3d

def FormKind.customResult? (form : FormKind) : Option String :=
  match form.presentation with
  | .custom name => some name
  | _ => none

/-- Portable call description admitted from the independently classified Lean
interface. Runtime URLs and encoded expected signatures belong to publication. -/
structure Experiment where
  program : String
  declaration : String
  form : FormKind
  initialInput : String
  collapsed : Bool
  sourceLine : Nat
  sourceColumn : Nat
  /-- Actual owning module of the callable, separate from its document placement. -/
  producerModule : String
  /-- Actual full Lean export name; the declaration remains the author-selected entry. -/
  callable : String
  /-- The input's caption, when the author names it. -/
  label : Option String := none
  /-- The entry's parameter name, when its source gives one. -/
  parameter : Option String := none
  /-- The initial height of an HTML preview or HTML frame, in CSS pixels. -/
  height : Option Nat := none
  deriving ToJson, FromJson

/-- Reader controls and invocation need only this description. Native AST metadata
retains producer ownership and source locations for publication diagnostics. -/
def Experiment.browserDescription (experiment : Experiment) : Json :=
  let base : List (String × Json) := [
    ("program", toJson experiment.program),
    ("declaration", toJson experiment.declaration),
    ("callable", toJson experiment.callable),
    ("form", toJson experiment.form),
    ("initialInput", toJson experiment.initialInput),
    ("collapsed", toJson experiment.collapsed)]
  let extra : List (String × Json) :=
    (match experiment.label with | some l => [("label", toJson l)] | none => []) ++
    (match experiment.parameter with | some p => [("parameter", toJson p)] | none => []) ++
    (match experiment.height with | some h => [("height", toJson h)] | none => [])
  Json.mkObj (base ++ extra)

end VersoLeanRun
