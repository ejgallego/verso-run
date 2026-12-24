module
public import Verso.Output.Html
public import LeanRunGallery.Rules
public import LeanRunGallery.Life
public import LeanRunGallery.Queens
public import LeanRunGallery.Sorting
public import LeanRunGallery.Mandelbrot
public import LeanRunGallery.Lorenz
public import LeanRunGallery.Lissajous
public import LeanRunGallery.Stack
public meta import Lean.Elab.Term
public section

/-!
Pictures for the landing page. The site generator calls the same functions
that readers run, so each picture is one of that example's own frames.
-/

namespace LeanRunGallery.Stills
open VersoLeanRun
open Lean (Html)

private def hex (c : CanvasColor) : String :=
  s!"rgb({c.r} {c.g} {c.b} / {c.a.toNat.toFloat / 255})"

private def base64 (bytes : ByteArray) : String := Id.run do
  let digits := "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toList.toArray
  let mut text := ""
  for i in [0:bytes.size:3] do
    let byte := fun k => (bytes[i + k]?.getD 0).toNat
    let word := byte 0 * 65536 + byte 1 * 256 + byte 2
    let digit := fun k => digits[word / 64 ^ (3 - k) % 64]!
    text := text.push (digit 0) |>.push (digit 1)
    text := text.push (if i + 1 < bytes.size then digit 2 else '=')
    text := text.push (if i + 2 < bytes.size then digit 3 else '=')
  return text

/-- An uncompressed 24-bit BMP, stored from the bottom row up. -/
private def bitmap (width height : Nat) (rgba : ByteArray) : ByteArray := Id.run do
  let u32 := Scene3D.pushUInt32LE
  let padding := (4 - width * 3 % 4) % 4
  let size := (width * 3 + padding) * height
  let mut out := ByteArray.mk #[66, 77]
  for n in [54 + size, 0, 54, 40, width, height] do out := u32 out n.toUInt32
  out := out ++ ⟨#[1, 0, 24, 0]⟩
  for n in [0, size, 2835, 2835, 0, 0] do out := u32 out n.toUInt32
  for row in [:height] do
    for col in [:width] do
      let i := ((height - 1 - row) * width + col) * 4
      out := out.push rgba[i + 2]! |>.push rgba[i + 1]! |>.push rgba[i]!
    for _ in [:padding] do out := out.push 0
  return out

private def command (view : CanvasView) : CanvasCmd → String
  | .clear c => s!"<rect width=\"{view.width}\" height=\"{view.height}\" fill=\"{hex c}\"/>"
  | .fillRect x y w h c => s!"<rect x=\"{x}\" y=\"{y}\" width=\"{w}\" height=\"{h}\" fill=\"{hex c}\"/>"
  | .strokeRect x y w h l c =>
    s!"<rect x=\"{x}\" y=\"{y}\" width=\"{w}\" height=\"{h}\" fill=\"none\" stroke=\"{hex c}\" stroke-width=\"{l}\"/>"
  | .fillCircle x y r c => s!"<circle cx=\"{x}\" cy=\"{y}\" r=\"{r}\" fill=\"{hex c}\"/>"
  | .strokeCircle x y r l c =>
    s!"<circle cx=\"{x}\" cy=\"{y}\" r=\"{r}\" fill=\"none\" stroke=\"{hex c}\" stroke-width=\"{l}\"/>"
  | .line x y x' y' l c =>
    s!"<path d=\"M{x} {y}L{x'} {y'}\" stroke=\"{hex c}\" stroke-width=\"{l}\"/>"
  | .polyline ps l c closed =>
    s!"<path d=\"{path ps}{if closed then "Z" else ""}\" fill=\"none\" stroke=\"{hex c}\" stroke-width=\"{l}\" stroke-linejoin=\"round\"/>"
  | .fillPolygon ps c => s!"<path d=\"{path ps}Z\" fill=\"{hex c}\"/>"
  | .text .. => ""
where
  path (ps : Array CanvasPoint) : String :=
    "M" ++ "L".intercalate (ps.map fun p => s!"{short p.x} {short p.y}").toList
  /-- One decimal is enough for a small picture. -/
  short (x : Float) : String :=
    let n := (x.abs * 10).round.toUInt64.toNat
    let tenths := if n % 10 == 0 then "" else s!".{n % 10}"
    s!"{if x < 0 then "-" else ""}{n / 10}{tenths}"

/-- Draw a canvas result as SVG, with any pixel buffer as an embedded image. -/
def canvas (view : CanvasView) (fit : String := "slice") : Html :=
  let image := view.pixels.elim "" fun rgba =>
    let data := base64 (bitmap view.width.toNat view.height.toNat rgba)
    s!"<image width=\"{view.width}\" height=\"{view.height}\" href=\"data:image/bmp;base64,{data}\"/>"
  .raw <| s!"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {view.width} {view.height}\" aria-hidden=\"true\" preserveAspectRatio=\"xMidYMid {fit}\">"
    ++ image ++ String.join (view.commands.map (command view)).toList ++ "</svg>"

private def after (display : Display σ ε CanvasView) (start : σ) (steps : Nat) : CanvasView :=
  (display.observe (display.runFrom start steps).state).content

def rule (n : Nat) : Html :=
  canvas <| after (Rules.model Rules.next) { rule := n } 8

def mandelbrot : Html :=
  canvas <| after (Mandelbrot.model Mandelbrot.next Mandelbrot.escaped) { column := 151, row := 63 } 6

def queens : Html :=
  canvas (after (Queens.model Queens.safe Queens.step 8) ({ size := 8 }, 0) 32) "meet"

def curve : Html :=
  let model := Lissajous.model Lissajous.point 20
  canvas <| after model (model.update model.initial (.tune ⟨3, 2⟩)) 0

def life : Html :=
  canvas <| after (Life.model Life.rule Life.gun) (Life.model Life.rule Life.gun).initial 104

/-- The scene from its opening camera, projected here because the page has no WebGL yet. -/
def lorenz : Html :=
  let eye : Vec3 := ⟨0.9, 0.5, 5.1⟩
  let ahead := (eye.scale (-1)).normalize
  let right := (ahead.cross ⟨0, 1, 0⟩).normalize
  let up := right.cross ahead
  let project := fun (p : Vec3) =>
    let p := (Lorenz.place p).sub eye
    let k := 220 / Float.tan (22.5 * 3.14159265 / 180) / p.dot ahead
    ({ x := 360 + k * p.dot right, y := 220 - k * p.dot up } : CanvasPoint)
  let path := Lorenz.path Lorenz.flow 4000
  let (first, second) := (path ⟨1, 1, 20⟩, path ⟨1.00001, 1, 20⟩)
  canvas <| .ofCommands 720 440 #[
    .clear (.rgb 12 16 28),
    .polyline (first.map project) 1 (.rgb 118 227 202),
    .polyline (second.map project) 1 (.rgb 255 191 105)]

def sorting : Html :=
  Sorting.draw (((Sorting.stages [] [31, 74, 12, 90, 55, 8, 67, 43, 82, 25, 60, 38])[7]?).getD ([], []))

def stack : Html :=
  ((Stack.run "6 7 * 2 +").steps[1]?.map (·.content)).getD .empty

/-- A definition as it is written in its module, up to the next blank line. -/
def excerpt (source start : String) : String :=
  let lines := (source.splitOn "\n").dropWhile (!·.startsWith start)
  "\n".intercalate (lines.takeWhile (!·.isEmpty))

open Lean Elab Term Meta in
/-- The type of a published function, read from its declaration. -/
elab "type_of% " name:ident : term => do
  let info ← getConstInfo (← realizeGlobalConstNoOverload name)
  let shorten := fun (c : Core.Context) =>
    { c with openDecls := [`VersoLeanRun, `Lean.Vir, `LeanRunGallery.Sorting].map (.simple · []) }
  let type ← withTheReader Core.Context shorten <| ppExpr info.type
  return mkStrLit (type.pretty (width := 1000))

structure Card where
  title : String
  href : String
  /-- The part of the source that produces the picture. -/
  code : String
  blurb : String
  picture : Html
  /-- Pictures drawn for a white page sit on white. -/
  light : Bool := false
  /-- An extra style class for a larger card. -/
  size : String := ""
  /-- A theorem about the published function. -/
  theorem? : Option String := none

def Card.html (c : Card) : Html :=
  html%{<li class={c.size}><a href={c.href}>
    <span class={if c.light then "plate light" else "plate"} aria-hidden="true">{c.picture}</span>
    <strong>{c.title}</strong>
    <span class="blurb">{c.blurb}</span></a>
    <pre><code>{c.code}</code></pre>
    {c.theorem?.elim .empty fun t => html%{<code class="theorem">{t}</code>}}</li>}

def cards (items : Array Card) : Html :=
  html%{<ul class="gallery">{Html.ofArray (items.map Card.html)}</ul>}

end LeanRunGallery.Stills
