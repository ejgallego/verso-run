module
public import VersoManual
open Verso Genre Manual

#doc (Manual) "The leanRun block" =>

%%%
tag := "guide-reference"
file := "reference"
%%%

A `leanRun` block shows Lean code with a form that calls one of its functions.
The function's type decides both sides of the form: the argument type gives the
input control, and the result type gives the display. This chapter lists the
supported types, the block's arguments and the limits on a run.
{ref "guide-authoring"}[Authoring runnable examples] introduces the same block
with working code.

# Forms of the block
%%%
tag := "guide-reference-forms"
%%%

:::table +header
*
  * Block
  * Code shown to readers
  * Function it can call
*
  * `leanRun (entry := f)`
  * The commands inside the block, which Lean elaborates as part of the document
  * Any suitable function in scope, defined in the block or imported
*
  * `leanRunAnchor region (entry := f)`
  * A quotation of a marked region in an imported module, checked against its source
  * A function defined in that region
:::

Both blocks accept the same arguments, types and limits. They work in
Manual, Blog and Slides documents. Definitions in a `leanRun` block stay
available in later blocks.

# The entry function
%%%
tag := "guide-reference-entry"
%%%

The `entry` argument names the function that Run calls. The function must

- be public, and compile to executable code;
- take exactly one explicit argument, with no implicit, instance or type arguments;
- have one of the {ref "guide-reference-inputs"}[input types] and one of the
  {ref "guide-reference-results"}[result types] below;
- be pure, except that live displays return an action in `Lean.Vir.RuntimeM`.

The document build checks these conditions and reports the entry that fails.
A function of several values needs a wrapper that reads them from one `String`.
Helper functions are compiled with the entry and need no annotation.

# Input types
%%%
tag := "guide-reference-inputs"
%%%

:::table +header
*
  * Argument type
  * Control
  * Accepted input
  * Initial value
*
  * `String`
  * Text field, or a textarea with `+multiline`
  * Up to 4,096 UTF-16 code units
  * Empty
*
  * `Nat`
  * Text field
  * Up to 256 decimal digits
  * `0`
*
  * `UInt64`
  * Text field
  * Decimal numbers up to 18446744073709551615
  * `0`
*
  * `Bool`
  * Choice of `true` or `false`
  * Either value
  * `false`
:::

Numbers reach Lean exactly, including those too large for a JavaScript number.
Signs, spaces, decimal points and exponents are rejected. The message appears
under the field, and Lean does not run.

# Result types
%%%
tag := "guide-reference-results"
%%%

Text results have the same type as the argument. Every other result type
accepts any of the four input types.

:::table +header
*
  * Result type
  * What readers see
  * Reader controls
*
  * `String`, `Nat`, `UInt64` or `Bool`, the same as the argument
  * Plain text
  * None
*
  * `Lean.Html`
  * HTML or SVG in an isolated frame
  * Resize the frame
*
  * [`CanvasView`](../api/VersoLeanRun/Canvas/)
  * A 2D picture made of pixels, drawing commands or both, with a caption
  * None
*
  * [`Scene3DView`](../api/VersoLeanRun/Scene3D/)
  * A 3D scene of meshes, lines and points, with a caption
  * Orbit and zoom
*
  * [`Sequence α` or `SequenceView`](../api/VersoLeanRun/Sequence/)
  * A recording of 1 to 128 labelled frames
  * Play, previous, next, or select a frame
*
  * [`Automaton α` or `AutomatonView`](../api/VersoLeanRun/Automaton/)
  * A simulation that computes each state when it is needed
  * Play, Pause and Step
*
  * [`RuntimeM (DisplayView Lean.Html)`](../api/VersoLeanRun/DisplaySession/)
  * A live HTML or SVG display
  * Sliders, and Play or Step if the model offers steps
*
  * [`RuntimeM (DisplayView CanvasView)`](../api/VersoLeanRun/DisplaySession/)
  * A live 2D picture
  * Sliders, and Play or Step if the model offers steps
*
  * A type with a [`CustomResult`](../api/VersoLeanRun/Result/) instance
  * A display supplied by a document extension
  * Set by the extension
:::

For `Sequence α` and `Automaton α`, states of type `Lean.Html` keep their markup.
Other states need a `ToString` instance and appear as text. Use `.view render`
to draw them another way. The type `α` cannot depend on the input value.

Automata and `RuntimeM` displays are live: the model stays in the worker between
steps. A Manual that contains one must
{ref "guide-authoring-setup"}[allow WebAssembly compilation] in its page policy.

# Arguments
%%%
tag := "guide-reference-arguments"
%%%

:::table +header
*
  * Argument
  * Meaning
  * Default
*
  * `(entry := My.function)`
  * The function to call
  * Required
*
  * `(input := "...")`
  * The initial input, always written as a string. It does not run on page load.
  * See {ref "guide-reference-inputs"}[Input types]
*
  * `(label := "...")`
  * A caption for the input
  * The parameter's name and type, such as `seed : String`, or the kind of input
    if the parameter has no name
*
  * `(height := 320)`
  * Initial height of an HTML frame in pixels, from 80 to 1200. Canvases and 3D
    scenes set their own size.
  * 190 for `Lean.Html`; 240 for sequences, automata and live HTML displays
*
  * `+multiline`
  * Use a textarea for a `String` argument. Ctrl+Enter or ⌘+Enter runs it.
  * Off
*
  * `+collapsed`
  * Fold the code behind “View Lean implementation”
  * Off
:::

`leanRunAnchor` also takes the name of the region, before the named arguments,
and these options:

:::table +header
*
  * Argument
  * Meaning
  * Default
*
  * `(module := My.Module)`
  * The imported module that contains the region
  * The option `verso.exampleModule`
*
  * `(project := ".")`
  * The Lake project that contains the module, which must be the document's own
  * The option `verso.exampleProject`
*
  * `-showProofStates`
  * Leave out proof states from the highlighted code
  * Shown
*
  * `-defSite`
  * Do not make this copy the target of links to its definitions
  * Verso chooses
:::

Unknown arguments are errors, as are `-keep` and `+error` from ordinary `lean` blocks.

# Limits
%%%
tag := "guide-reference-limits"
%%%

:::table +header
*
  * Limit
  * Value
*
  * Text in one result, including labels, content and errors
  * 65,536 UTF-16 code units
*
  * Frames in a sequence
  * 128
*
  * Values in one structured result
  * 16,384, nested at most 128 deep
*
  * Canvas width and height
  * 2,048 pixels each
*
  * Running time
  * None; readers can choose Stop at any point
:::

A result over a limit is reported as an error and is never shortened. The limits
are checked on the finished result, so they do not bound the memory a function uses.

Each block runs in its own worker, with no access to the page. HTML results can
use inline styles and data images. Scripts and external resources in them
are blocked.
