module
public import VersoLeanRun
open Verso Genre Manual VersoLeanRun
set_option compiler.postponeCompile false
#doc (Manual) "Negative text height fixture" =>

```leanRun (entry := textHeightValue) (height := 200)
public def textHeightValue (value : Nat) : Nat := value
```
