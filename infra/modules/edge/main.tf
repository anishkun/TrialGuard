# Everything public goes through CloudFront (docs/15-architecture.md §15.2, §15.10):
#   api.<domain>   → load balancer → API      (caching off; adds the free JA4 TLS fingerprint header)
#   app.<domain>   → load balancer → dashboard (caching off)
#   js.<domain>    → S3: the browser SDK bundle
#   docs.<domain>  → S3: the docs site
# The load balancer only accepts traffic from CloudFront's origin-facing addresses.

terraform {
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.us_east_1]
    }
  }
}

variable "name" {
  type = string
}

variable "domain" {
  type = string
}

variable "zone_id" {
  type = string
}

variable "alb_origins" {
  description = "Subdomain => origin hostname served by the load balancer, e.g. { api = \"origin-api.example.com\" }."
  type        = map(string)
}

# --- Certificate (CloudFront certificates must live in us-east-1) --------------------------------------

resource "aws_acm_certificate" "edge" {
  provider                  = aws.us_east_1
  domain_name               = var.domain
  subject_alternative_names = ["*.${var.domain}"]
  validation_method         = "DNS"
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "edge_validation" {
  for_each = { for o in aws_acm_certificate.edge.domain_validation_options : o.domain_name => o }
  zone_id  = var.zone_id
  name     = each.value.resource_record_name
  type     = each.value.resource_record_type
  records  = [each.value.resource_record_value]
  ttl      = 300

  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "edge" {
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.edge.arn
  validation_record_fqdns = [for r in aws_route53_record.edge_validation : r.fqdn]
}

# --- Policies ------------------------------------------------------------------------------------------------

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_response_headers_policy" "security" {
  name = "Managed-SecurityHeadersPolicy"
}

# Forward everything the app needs, plus two CloudFront-generated headers:
# the JA4 TLS fingerprint (§15.4) and the true viewer address.
resource "aws_cloudfront_origin_request_policy" "app" {
  name = "${var.name}-app"
  cookies_config {
    cookie_behavior = "all"
  }
  query_strings_config {
    query_string_behavior = "all"
  }
  headers_config {
    header_behavior = "allViewerAndWhitelistCloudFront"
    headers {
      items = ["CloudFront-Viewer-JA4-Fingerprint", "CloudFront-Viewer-Address"]
    }
  }
}

# --- Dynamic sites: API and dashboard -------------------------------------------------------------------------

resource "aws_cloudfront_distribution" "alb" {
  for_each        = var.alb_origins
  enabled         = true
  comment         = "${var.name} ${each.key}"
  aliases         = ["${each.key}.${var.domain}"]
  price_class     = "PriceClass_100"
  http_version    = "http2and3"
  is_ipv6_enabled = true
  web_acl_id      = var.waf ? aws_wafv2_web_acl.edge[each.key].arn : null

  origin {
    origin_id   = "alb"
    domain_name = each.value
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  default_cache_behavior {
    target_origin_id           = "alb"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id   = aws_cloudfront_origin_request_policy.app.id
    response_headers_policy_id = data.aws_cloudfront_response_headers_policy.security.id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.edge.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}

# --- Static sites: SDK and docs ----------------------------------------------------------------------------------

locals {
  static_sites = toset(["js", "docs"])
}

resource "aws_s3_bucket" "static" {
  for_each      = local.static_sites
  bucket_prefix = "${var.name}-${each.key}-"
}

resource "aws_s3_bucket_public_access_block" "static" {
  for_each                = local.static_sites
  bucket                  = aws_s3_bucket.static[each.key].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_cloudfront_origin_access_control" "static" {
  name                              = "${var.name}-static"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Astro builds `/guide/index.html`; map `/guide/` to it.
resource "aws_cloudfront_function" "index" {
  name    = "${var.name}-index"
  runtime = "cloudfront-js-2.0"
  code    = <<-EOT
    function handler(event) {
      var r = event.request;
      if (r.uri.endsWith('/')) r.uri += 'index.html';
      else if (!r.uri.includes('.')) r.uri += '/index.html';
      return r;
    }
  EOT
}

resource "aws_cloudfront_distribution" "static" {
  for_each            = local.static_sites
  enabled             = true
  comment             = "${var.name} ${each.key}"
  aliases             = ["${each.key}.${var.domain}"]
  price_class         = "PriceClass_100"
  http_version        = "http2and3"
  is_ipv6_enabled     = true
  default_root_object = "index.html"

  origin {
    origin_id                = "s3"
    domain_name              = aws_s3_bucket.static[each.key].bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.static.id
  }

  default_cache_behavior {
    target_origin_id           = "s3"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.optimized.id
    response_headers_policy_id = data.aws_cloudfront_response_headers_policy.security.id
    dynamic "function_association" {
      for_each = each.key == "docs" ? [1] : []
      content {
        event_type   = "viewer-request"
        function_arn = aws_cloudfront_function.index.arn
      }
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.edge.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}

data "aws_iam_policy_document" "static" {
  for_each = local.static_sites
  statement {
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.static[each.key].arn}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.static[each.key].arn]
    }
  }
}

resource "aws_s3_bucket_policy" "static" {
  for_each = local.static_sites
  bucket   = aws_s3_bucket.static[each.key].id
  policy   = data.aws_iam_policy_document.static[each.key].json
}

# --- DNS ---------------------------------------------------------------------------------------------------------

resource "aws_route53_record" "alb" {
  for_each = var.alb_origins
  zone_id  = var.zone_id
  name     = "${each.key}.${var.domain}"
  type     = "A"
  alias {
    name                   = aws_cloudfront_distribution.alb[each.key].domain_name
    zone_id                = aws_cloudfront_distribution.alb[each.key].hosted_zone_id
    evaluate_target_health = false
  }
}

resource "aws_route53_record" "static" {
  for_each = local.static_sites
  zone_id  = var.zone_id
  name     = "${each.key}.${var.domain}"
  type     = "A"
  alias {
    name                   = aws_cloudfront_distribution.static[each.key].domain_name
    zone_id                = aws_cloudfront_distribution.static[each.key].hosted_zone_id
    evaluate_target_health = false
  }
}

output "static_buckets" {
  value = { for k, b in aws_s3_bucket.static : k => b.bucket }
}

output "static_distribution_ids" {
  value = { for k, d in aws_cloudfront_distribution.static : k => d.id }
}
