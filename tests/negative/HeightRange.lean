module
public import VersoLeanRun
open Verso Genre Manual VersoLeanRun
set_option compiler.postponeCompile false
#doc (Manual) "Negative frame height fixture" =>

```leanRun (entry := shortCard) (height := 40)
public def shortCard (name : String) : Lean.Html := .text name
```
