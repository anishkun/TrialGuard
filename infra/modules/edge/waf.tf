# WAF in front of the API and dashboard distributions (CloudFront scope, so it lives in us-east-1).
#
# The two get different rules on purpose:
#   api.  Only known-exploit signatures (Log4j, path traversal and the like). Signups from Tor, VPNs
#         and bad-reputation addresses must reach the API to be *scored*: blocking them at the edge
#         would hide the very signals TrialGuard exists to report. Body inspection is left off
#         because customer metadata is arbitrary JSON, and a false positive breaks a signup flow.
#   app.  The dashboard is ours: IP reputation, the common rule set, known bad inputs, and a
#         per-address limit on sign-in attempts against credential stuffing.

variable "waf" {
  description = "Attach WAF web ACLs to the API and dashboard distributions (about $5 per ACL per month plus requests)."
  type        = bool
  default     = true
}

locals {
  waf_rules = {
    api = [
      { name = "AWSManagedRulesKnownBadInputsRuleSet", priority = 10, count_rules = [] },
    ]
    app = [
      { name = "AWSManagedRulesAmazonIpReputationList", priority = 10, count_rules = [] },
      { name = "AWSManagedRulesKnownBadInputsRuleSet", priority = 20, count_rules = [] },
      # Dashboard forms are small, but a bulk allow-list paste can pass the 8 KB body rule.
      { name = "AWSManagedRulesCommonRuleSet", priority = 30, count_rules = ["SizeRestrictions_BODY"] },
    ]
  }
}

resource "aws_wafv2_web_acl" "edge" {
  for_each = var.waf ? { for k in keys(var.alb_origins) : k => local.waf_rules[k] } : {}
  provider = aws.us_east_1
  name     = "${var.name}-${each.key}"
  scope    = "CLOUDFRONT"

  default_action {
    allow {}
  }

  dynamic "rule" {
    for_each = each.value
    content {
      name     = rule.value.name
      priority = rule.value.priority
      override_action {
        none {}
      }
      statement {
        managed_rule_group_statement {
          vendor_name = "AWS"
          name        = rule.value.name
          dynamic "rule_action_override" {
            for_each = rule.value.count_rules
            content {
              name = rule_action_override.value
              action_to_use {
                count {}
              }
            }
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "${var.name}-${each.key}-${rule.value.name}"
        sampled_requests_enabled   = true
      }
    }
  }

  dynamic "rule" {
    for_each = each.key == "app" ? [1] : []
    content {
      name     = "sign-in-rate"
      priority = 40
      action {
        block {}
      }
      statement {
        rate_based_statement {
          limit                 = 100
          evaluation_window_sec = 300
          aggregate_key_type    = "IP"
          scope_down_statement {
            byte_match_statement {
              search_string         = "/api/auth/sign-"
              positional_constraint = "STARTS_WITH"
              field_to_match {
                uri_path {}
              }
              text_transformation {
                priority = 0
                type     = "LOWERCASE"
              }
            }
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "${var.name}-${each.key}-sign-in-rate"
        sampled_requests_enabled   = true
      }
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "${var.name}-${each.key}"
    sampled_requests_enabled   = true
  }
}
