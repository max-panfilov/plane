variable "STUDIO_IMAGE" {
  default = "plane-studio-web:local"
}

variable "STUDIO_REVISION" {
  default = ""
}

target "client" {
  context = "."
  dockerfile = "apps/web/Dockerfile.web"
  target = "installer"
}

target "web" {
  context = "."
  dockerfile = "studio/Dockerfile.web"
  contexts = { client = "target:client" }
  args = { STUDIO_REVISION = STUDIO_REVISION }
  tags = [STUDIO_IMAGE]
}
