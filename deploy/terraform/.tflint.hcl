# tflint --init && tflint --recursive --config "$(pwd)/.tflint.hcl"   (from deploy/terraform)

config {
  call_module_type = "local" # lint the examples' calls into ../../modules/upcheck too
}

plugin "terraform" {
  enabled = true
  preset  = "recommended"
}

plugin "aws" {
  enabled = true
  version = "0.50.0"
  source  = "github.com/terraform-linters/tflint-ruleset-aws"
}
