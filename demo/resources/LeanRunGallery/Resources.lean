module
public import Vir.Resources.Assets

public def LeanRunGallery.resources : Vir.Resources.ResourceSet :=
  include_vir_assets (modules := #[LeanRunGallery.Examples])
