import Consumer.Chapter
import Consumer.Resources
import VersoLeanRun.Publish
import Presenter

open Verso Genre Manual

def main := manualMain (%doc Consumer.Chapter)
  (config := { contentSecurityPolicy := { allowWebAssemblyCompilation := true } })
  (extraSteps := [VersoLeanRun.publish Consumer.resources (presenters := Consumer.presenters)])
