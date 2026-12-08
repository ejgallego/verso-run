module
public import VersoLeanRun
open Verso Genre Manual VersoLeanRun
set_option compiler.postponeCompile false
#doc (Manual) "Parameterized custom result type" =>

```leanRun (entry := maybeCount)
public instance : CustomResult (Option Nat) := ⟨⟩
public def maybeCount (input : Nat) : Option Nat := some input
```
