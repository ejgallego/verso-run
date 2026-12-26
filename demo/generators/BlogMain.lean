import LeanRunBlog.Home
import LeanRunBlog.Page
import LeanRunBlog.Index
import LeanRunBlog.Post
import LeanRunBlog.HomeResources
import LeanRunBlog.Resources
import LeanRunBlog.PostResources
import VersoLeanRun.Blog.Publish

open Verso Genre Blog

section
open Template
open Verso Doc Output Html
open Lean (Html)

/-- The home page marks its article for `demo-landing.css` and has its own links
in place of the blog's navigation. -/
def landingPage : Template := do
  pure html%{<article class="landing">
    <nav aria-label="Documentation"><strong>verso-run</strong>
      <a href="../guide/reference/">Reference</a><a href="../guide/">Guide</a>
      <a href="../api/">API</a>
      <a href="https://github.com/ejgallego/verso-run">GitHub</a></nav>
    <h1>{← param "title"}</h1>{← param "content"}</article>}

end

def theme : Theme :=
  { Theme.default with cssFiles := #[
      ("demo-landing.css", include_str "../../web/demo-landing.css"),
      ("demo-code.css", include_str "../../web/demo-code.css")] }
  |>.override #[] ⟨landingPage, id⟩

def site : Site := .page `LeanRunBlog.Home (%doc LeanRunBlog.Home) #[
  .page "page" `LeanRunBlog.Page (%doc LeanRunBlog.Page) #[],
  .blog "notes" `LeanRunBlog.Index (%doc LeanRunBlog.Index)
    #[{id := `LeanRunBlog.Post, contents := %doc LeanRunBlog.Post}]]

def main (args : List String) : IO UInt32 := do
  let (mode, destination) ← match args with
    | [] => pure ("normal", ("_out/blog" : System.FilePath))
    | ["--output", path] => pure ("normal", (⟨path⟩ : System.FilePath))
    | ["--check", mode, "--output", path] => pure (mode, (⟨path⟩ : System.FilePath))
    | _ => throw <| IO.userError "usage: lean-run-blog-demo [--output DIRECTORY]"
  let resources ← IO.ofExcept do
    VersoLeanRun.combineResources LeanRunBlog.homeResources
      (← VersoLeanRun.combineResources LeanRunBlog.pageResources LeanRunBlog.postResources)
  let resources := if mode == "missing" then { resources with programs := #[] } else resources
  let selected ← match mode with
    | "normal" | "missing" => pure site
    | "malformed" =>
      let bad : Doc.Block Page := .other (.component `VersoLeanRun.Blog.leanRun .null) #[]
      let home := { (%doc LeanRunBlog.Home) with content := #[bad] }
      pure <| Site.page `Malformed home #[]
    | _ => throw <| IO.userError s!"Unknown Blog check {mode}"
  VersoLeanRun.Blog.blogMain theme selected resources destination
