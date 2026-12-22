# The identity providers as the data source lists them: every attribute, those that do not matter here empty.
mock_provider "cloudflare" {
  mock_data "cloudflare_zero_trust_access_identity_providers" {
    defaults = {
      result = [
        { id = "google-id", type = "google", name = "Google", config = null, read_only = false, saml_certificate_set = null, saml_certificate_set_id = null, scim_config = null },
        { id = "pin-id", type = "onetimepin", name = "Code", config = null, read_only = false, saml_certificate_set = null, saml_certificate_set_id = null, scim_config = null },
      ]
    }
  }
}

override_module {
  target  = module.online
  outputs = { zone_id = "zone", records = [] }
}

variables {
  account_id = "account"
}

# The record and the application are made by hand in the dashboard and imported: these are the attributes that must
# match what was made, or the import plans a change.
run "the_host_goes_through_cloudflare" {
  command = plan
  assert {
    condition = (cloudflare_dns_record.this.name == "cache.cocreiamo.com" && cloudflare_dns_record.this.type == "AAAA"
      && cloudflare_dns_record.this.content == "100::" && cloudflare_dns_record.this.proxied && cloudflare_dns_record.this.ttl == 1
    && cloudflare_dns_record.this.comment == "Managed by cocreiamo/platform, serve-build-cache/access")
    error_message = "cache.cocreiamo.com is an AAAA record to 100::, proxied, with the mark of this module."
  }
}

run "the_people_sign_in_with_google_for_a_day" {
  command = plan
  assert {
    condition     = cloudflare_zero_trust_access_application.this.session_duration == "24h" && tolist(cloudflare_zero_trust_access_application.this.allowed_idps) == tolist(["google-id"])
    error_message = "A session of 24 hours, with the sign-in with Google alone (not the code by e-mail of clients)."
  }
  assert {
    condition = (cloudflare_zero_trust_access_application.this.name == "cache" && cloudflare_zero_trust_access_application.this.domain == "cache.cocreiamo.com"
    && cloudflare_zero_trust_access_application.this.type == "self_hosted")
    error_message = "Access stands in front of the whole host cache.cocreiamo.com, every cache under it."
  }
  assert {
    condition     = cloudflare_zero_trust_access_application.this.auto_redirect_to_identity == true && cloudflare_zero_trust_access_application.this.app_launcher_visible == false
    error_message = "Straight to Google, and hidden from the launcher."
  }
  assert {
    condition     = length(cloudflare_zero_trust_access_application.this.policies) == 1 && cloudflare_zero_trust_access_application.this.policies[0].decision == "allow"
    error_message = "One policy, which lets in."
  }
  assert {
    condition     = [for rule in cloudflare_zero_trust_access_application.this.policies[0].include : rule.email_domain.domain] == ["cocreiamo.com"]
    error_message = "The policy lets in the people of cocreiamo.com."
  }
}

run "refuses_without_google" {
  command = plan
  override_data {
    target = data.cloudflare_zero_trust_access_identity_providers.all
    values = { result = [{ id = "pin-id", type = "onetimepin", name = "Code", config = null, read_only = false, saml_certificate_set = null, saml_certificate_set_id = null, scim_config = null }] }
  }
  expect_failures = [cloudflare_zero_trust_access_application.this]
}

run "refuses_a_host_that_is_taken" {
  command = plan
  override_module {
    target  = module.online
    outputs = { zone_id = "zone", records = [{ id = "1", name = "cache.cocreiamo.com", type = "A", content = "192.0.2.1", comment = "", automatic = false }] }
  }
  expect_failures = [cloudflare_dns_record.this]
}
