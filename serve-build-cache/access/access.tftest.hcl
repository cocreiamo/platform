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

run "the_host_goes_to_the_worker" {
  command = plan
  assert {
    condition     = cloudflare_workers_route.this.pattern == "build-cache.cocreiamo.com/*" && cloudflare_workers_route.this.script == "build-cache" && cloudflare_dns_record.this.proxied
    error_message = "build-cache.cocreiamo.com goes through Cloudflare to the Worker."
  }
}

run "the_people_sign_in_with_google_for_a_day" {
  command = plan
  assert {
    condition     = cloudflare_zero_trust_access_application.this.session_duration == "24h" && tolist(cloudflare_zero_trust_access_application.this.allowed_idps) == tolist(["google-id"])
    error_message = "A session of 24 hours, with the sign-in with Google alone (not the code by e-mail of clients)."
  }
  assert {
    condition     = cloudflare_zero_trust_access_application.this.domain == "build-cache.cocreiamo.com" && cloudflare_zero_trust_access_application.this.policies[0].decision == "allow"
    error_message = "Access stands in front of the host and lets the people in."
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
    outputs = { zone_id = "zone", records = [{ id = "1", name = "build-cache.cocreiamo.com", type = "A", content = "192.0.2.1", comment = "", automatic = false }] }
  }
  expect_failures = [cloudflare_dns_record.this]
}
