module
public import Vir.Resources.Assets

public def LeanRunBlog.homeResources : Vir.Resources.ResourceSet :=
  include_vir_assets (modules := #[LeanRunBlog.Home])
