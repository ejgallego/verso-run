module
public import VersoLeanRun.Views
public section

namespace LeanRunGallery.Sorting
open VersoLeanRun Lean

/-- The part already sorted, and the values still to insert. -/
abbrev Stage := List Nat × List Nat

def parse (input : String) : Except String (List Nat) := do
  let words := (input.splitOn " ").filter (!·.isEmpty)
  if words.isEmpty || words.length > 24 then throw "Enter 1 to 24 numbers separated by spaces."
  words.mapM fun word => match word.toNat? with
    | some n => if n ≤ 99 then pure n else throw s!"{n} is too large. Use numbers up to 99."
    | none => throw s!"'{word}' is not a natural number."

/-- The sorted part is teal, the value being inserted gold and the rest grey. -/
def draw : Stage → Html := fun (sorted, rest) =>
  let values := (sorted ++ rest).toArray
  let count := values.size
  let bars := values.mapIdx fun i n =>
    let color := if i < sorted.length then "#0d9488" else if i == sorted.length then "#d9822b" else "#b8c4d0"
    let height := 6 + n * 150 / 99
    html%{<g><rect x={toString (i * 28 + 3)} y={toString (172 - height)} width="22"
        height={toString height} rx="3" fill={color}></rect>
      <text x={toString (i * 28 + 14)} y="190" text-anchor="middle" font-size="12"
        font-family="system-ui" fill="#40546a">{toString n}</text></g>}
  html%{<svg xmlns="http://www.w3.org/2000/svg" viewBox={s!"0 0 {count * 28} 196"} role="img"
      aria-label={s!"Sorted {sorted}, remaining {rest}"}
      style={s!"display:block;margin:0 auto;width:100%;max-width:{count * 40}px;height:auto;max-height:230px"}>
    {Html.ofArray bars}</svg>}

/-- The picture of a stage above the call that leads to the next one. -/
private def explain (insert : Nat → List Nat → List Nat) (stage : Stage) : Html :=
  let call := match stage with
    | (sorted, x :: _) => s!"insert {x} {sorted} = {insert x sorted}"
    | (sorted, []) => s!"sorted = {sorted}"
  html%{<div style="padding:10px 14px">{draw stage}<p style="margin:14px 0 0;font:14px/1.5 ui-monospace,Menlo,Consolas,monospace;color:#1e2936;overflow-wrap:anywhere">{call}</p></div>}

private def label : Stage → String
  | (_, x :: _) => s!"Insert {x}"
  | (_, []) => "Sorted"

def record (insert : Nat → List Nat → List Nat) (stages : List Nat → List Nat → List Stage)
    (input : String) : SequenceView :=
  match parse input with
  | .error message => .error message
  | .ok values =>
    let frame := fun stage => ({ label := label stage, content := explain insert stage } : Frame Html)
    match stages [] values with
    | [] => .error "There is nothing to show."
    | first :: others => { initial := frame first, steps := (others.map frame).toArray }

-- ANCHOR: sort
/-- Put `x` before the first value `≥ x`. -/
def insert (x : Nat) : List Nat → List Nat
  | [] => [x]
  | y :: ys =>
    if x ≤ y then x :: y :: ys
    else y :: insert x ys

/-- The sorted part and the rest, at each stage. -/
def stages (sorted : List Nat) :
    List Nat → List Stage
  | [] => [(sorted, [])]
  | x :: rest =>
    (sorted, x :: rest) ::
      stages (insert x sorted) rest

def watch (input : String) : SequenceView :=
  record insert stages input
-- ANCHOR_END: sort

-- ANCHOR: result
/-- The result is the sorted part of the last stage. -/
def sort (values : List Nat) : List Nat :=
  ((stages [] values).getLast?.map (·.1)).getD []
-- ANCHOR_END: result

-- ANCHOR: proof
theorem insert_perm (x : Nat) (ys : List Nat) : (insert x ys).Perm (x :: ys) := by
  induction ys with
  | nil => exact .refl _
  | cons y ys ih =>
    simp only [insert]
    split
    · exact .refl _
    · exact (ih.cons y).trans (.swap x y ys)

theorem insert_sorted (x : Nat) (ys : List Nat) (h : ys.Pairwise (· ≤ ·)) :
    (insert x ys).Pairwise (· ≤ ·) := by
  induction ys with
  | nil => simp [insert]
  | cons y ys ih =>
    have ⟨first, rest⟩ := List.pairwise_cons.mp h
    simp only [insert]
    split
    · refine List.pairwise_cons.mpr ⟨fun z hz => ?_, h⟩
      cases List.mem_cons.mp hz with
      | inl e => omega
      | inr m => have := first z m; omega
    · refine List.pairwise_cons.mpr ⟨fun z hz => ?_, ih rest⟩
      cases List.mem_cons.mp ((insert_perm x ys).mem_iff.mp hz) with
      | inl e => omega
      | inr m => exact first z m

theorem last_stage (sorted values : List Nat) (h : sorted.Pairwise (· ≤ ·)) :
    ∃ result, (stages sorted values).getLast? = some (result, []) ∧
      result.Pairwise (· ≤ ·) ∧ result.Perm (sorted ++ values) := by
  induction values generalizing sorted with
  | nil => exact ⟨sorted, by simp [stages], h, by simp⟩
  | cons x rest ih =>
    obtain ⟨result, last, ordered, perm⟩ := ih (insert x sorted) (insert_sorted x sorted h)
    refine ⟨result, ?_, ordered, perm.trans ?_⟩
    · simp [stages, List.getLast?_cons, last]
    · exact ((insert_perm x sorted).append_right rest).trans List.perm_middle.symm
-- ANCHOR_END: proof

-- ANCHOR: correct
abbrev Increasing (values : List Nat) : Prop := values.Pairwise (· ≤ ·)

/-- The result is increasing and has the same values. -/
theorem sort_correct (values : List Nat) :
    Increasing (sort values) ∧ (sort values).Perm values := by
  obtain ⟨result, last, ordered, perm⟩ := last_stage [] values .nil
  simpa [sort, last] using And.intro ordered perm
-- ANCHOR_END: correct

end LeanRunGallery.Sorting
