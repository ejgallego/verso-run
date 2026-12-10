module
public import VersoManual
open Verso Genre Manual

#doc (Manual) "When an example cannot run" =>

%%%
tag := "guide-troubleshooting"
file := "troubleshooting"
%%%

There are three different places an error can occur: the author’s Lean code,
resource preparation/publication, or the reader’s browser. Start with the first
error in the build log; later errors may be consequences of it.

# The function does not fit a Run form
%%%
tag := "guide-troubleshooting-the-function-does-not-fit-a-run-form"
%%%

VIR supports more interfaces than this extension currently presents. For example,
an `Int → Int` function is a valid VIR interface, but a Run form accepts only
monomorphic functions with one explicit argument of type `String`, `Nat`, `Bool`,
or `UInt64`. The result can be the same scalar type, `Html`, a `Sequence` or `Automaton`
model, or its rendered view. Scalar, HTML, and model functions must be pure;
custom live views return an `AutomatonView` action.

The diagnostic names the entry, shows its type, and explains the form restriction:

```
Lean Run entry 'signedIdentity' has type Int → Int.
This interface is supported by VIR, but not by this Run form.
```

Use a wrapper that parses one text input and returns text or typed HTML. For a
multi-argument function, the wrapper can parse the arguments from that one input.
Functions returning `IO` do not have a Run form. Move that work to the document
build or expose a pure calculation. Live views use the separate `AutomatonView`
action described in the authoring guide.

# VIR rejects the interface
%%%
tag := "guide-troubleshooting-vir-rejects-the-interface"
%%%

Polymorphic or implicit arguments need a concrete wrapper with explicit runtime
types. Dependent results and some structures cannot cross the pinned runtime’s
interface boundary. The diagnostic includes VIR’s explanation:

```
Lean Run entry 'polymorphic' has an unsupported VIR interface.
Type: (α : Type) → α → α
VIR: VIR exports must use concrete runtime types; type parameter `α` is erased;
export a concrete wrapper instead
```

Check the reported argument or result and choose a supported representation.
Interface rejection is diagnosed before automatic registration, so adding an
export marker is not offered as the cure for an unsupported type.

# The definition is not executable or registered
%%%
tag := "guide-troubleshooting-the-definition-is-not-executable-or-registered"
%%%

Use an executable public definition instead of a theorem, axiom, private entry,
or `noncomputable` value. Proofs and noncomputable choices do not supply executable
code. The build registers the function named by `entry`, including functions
imported from another module. Read the first compilation or VIR dependency error;
adding an export annotation is not a remedy for missing executable code.

# The type is supported, but a dependency is unavailable
%%%
tag := "guide-troubleshooting-the-type-is-supported-but-a-dependency-is-unavailable"
%%%

A `String → String` entry can still call an operation missing from the locked
runtime. VIR checks the entry and the helper functions it calls.
Its errors identify the exported declaration and blocked dependency. Replace that
operation, choose a supported path, or wait for a compatible VIR provider update.

For example, `Lean.Expr.dbgToString` is unavailable in the pinned runtime.
VIR rejects its compiled dependency closure during entry registration or
resource packaging. Check the complete resource build as well as Lean elaboration.

Interface and resource-validation errors stop publication before new execution
resources are written. An existing publication plan belongs to an earlier
successful build; other output may already have changed. Deploy a new site only
after the complete build succeeds.

# Resource sets disagree about their runtime
%%%
tag := "guide-troubleshooting-resource-sets-disagree-about-their-runtime"
%%%

`combineResources`, `preparePublication`, and `slidesMain` reject
`RUNTIME_CONTENT_ID_CONFLICT` when sets carry different runtime identities,
even if their compiler compatibility matches. Build all carriers with the same
pinned VIR runtime. Corrupt inventories retain VIR's original validation error
rather than being silently discarded.

# A program bundle or callable is missing
%%%
tag := "guide-troubleshooting-a-program-bundle-or-callable-is-missing"
%%%

Add the document's module resource facet (for example,
`` `+MyChapter:virResourcePack ``) to the asset library's `needs`, and embed with
`include_vir_assets (modules := #[Module])`. Pass the complete returned
`ResourceSet` to the publisher for the document's genre:
{ref "guide-authoring-setup"}[`publish` for Manual],
{ref "guide-blog-publish-a-site"}[`blogMain` for Blog], or
{ref "guide-slides-publish-a-deck"}[`slidesMain` for Slides].
Publication reports the declaration,
callable-owning module, and document position when no matching bundle is available.
Identical bundles deduplicate; distinct bundles with the same module logical ID
produce `LOGICAL_ID_CONFLICT` before writing execution resources.

Each document's bundle contains the functions selected by its Run blocks,
including wrappers for imported functions. The source modules supply the compiled
dependencies. Before calling Lean, the browser checks that the published program
contains the selected function with the expected signature. A missing function
or a signature mismatch is reported during program validation.
See {ref "guide-authoring-setup"}[Project setup and publication] for complete project wiring.

If native registration fails, no new `publication.json` is accepted. An existing
output directory keeps its last successful publication plan.

# The reader sees a failure
%%%
tag := "guide-troubleshooting-the-reader-sees-a-failure"
%%%

Invalid natural-number inputs are rejected before invocation. Use non-negative
decimal digits; signs, spaces, fractions, and exponent notation are not accepted.
`Nat` and `UInt64` inputs accept at most 256 digits, including leading zeros;
UInt64 values must also fit in 64 bits.
Input edits clear ordinary results and recorded views. Live views keep their
current state until Restart applies the edits. Stop interrupts the worker, and
another Run starts a fresh example.

An example starts downloading Lean when it comes into view or the reader points
at it, so Run is usually immediate. On a slow network a Run can still wait for
the download; the status line names each phase, "Downloading Lean" with the
amount received, then "Starting Lean". Loading fails only when nothing arrives
for 30 seconds. Choose Run to retry; acquisition failures are not cached.

A stopped call settles immediately even while publication is loading. Other
examples can continue using the shared download; if all of them cancel, the next
Run starts a fresh download.

Resource or runtime errors appear as plain text with the selected declaration,
a suggested action, and the original diagnostic details. HTML previews are cleared on
failure. Choose Run to retry; failures are never replayed automatically. If the
problem persists, contact the document author with the details shown.

For missing JavaScript or Wasm resources, check the complete output directory
and the server's MIME types; see {ref "guide-hosting"}[hosting].
