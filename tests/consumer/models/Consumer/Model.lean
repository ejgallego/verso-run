module
public import VersoLeanRun.Views
public section

namespace Consumer
open VersoLeanRun

-- The same UInt64 transition used by the document-free client fixture.
def counter (seed : UInt64) : Automaton UInt64 :=
  { initial := seed, step := (· + 1) }

def finite (seed : UInt64) : Sequence UInt64 :=
  (counter seed).trace 3

def live (seed : UInt64) : Automaton UInt64 :=
  counter seed

def increment (seed : UInt64) : UInt64 := seed + 1

structure Packet where
  label : String
  bytes : ByteArray

instance : CustomResult Packet := ⟨⟩

def packet (seed : UInt64) : Packet :=
  { label := toString seed, bytes := ⟨#[seed.toUInt8, (seed + 1).toUInt8]⟩ }

def textPacket (text : String) : Packet :=
  { label := text, bytes := ⟨#[text.length.toUInt8, 0]⟩ }

structure BarChart where
  title : String
  bars : ByteArray

instance : CustomResult BarChart := ⟨⟩

def barChart (count : Nat) : BarChart :=
  let clamped := min count 8
  { title := s!"Bars ({clamped})",
    bars := ⟨Array.ofFn (n := clamped) fun i => ((i.1 + 1) * 10).toUInt8⟩ }

end Consumer
