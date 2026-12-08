import Consumer.Model
import VersoLeanRun.ResultPresenter

def Consumer.presenter : VersoLeanRun.ResultPresenter := {
  resultType := resultType% Consumer.Packet
  workerModule := some { path := "lean-run/packet/normalize.js", bytes := (include_str "web/normalize.js").toUTF8 }
  rendererModule := { path := "lean-run/packet/render.js", bytes := (include_str "web/render.js").toUTF8 }
}

def Consumer.chartPresenter : VersoLeanRun.ResultPresenter := {
  resultType := resultType% Consumer.BarChart
  rendererModule := { path := "lean-run/chart/render.js", bytes := (include_str "web/chart.js").toUTF8 }
}

def Consumer.presenters : Array VersoLeanRun.ResultPresenter :=
  #[Consumer.presenter, Consumer.chartPresenter]
