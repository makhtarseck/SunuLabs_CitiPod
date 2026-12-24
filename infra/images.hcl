# Images de production, construites en parallèle : docker buildx bake -f infra/images.hcl
variable "TAG" { default = "local" }

group "default" { targets = ["api", "migrate", "frontend", "python"] }

target "api" {
  dockerfile = "apps/api/Dockerfile"
  target     = "production"
  tags       = ["citipod/api:${TAG}"]
}

target "migrate" {
  dockerfile = "apps/api/Dockerfile"
  target     = "migrate"
  tags       = ["citipod/api-migrate:${TAG}"]
}

target "frontend" {
  name       = app
  matrix     = { app = ["citizen", "operator", "admin"] }
  dockerfile = "apps/${app}/Dockerfile"
  target     = "production"
  tags       = ["citipod/${app}:${TAG}"]
}

target "python" {
  name    = service
  matrix  = { service = ["ocr", "voice", "device-agent"] }
  context = "services/${service}"
  target  = "production"
  tags    = ["citipod/${service}:${TAG}"]
}
