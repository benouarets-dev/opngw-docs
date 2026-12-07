---
title: Administrators
description: Manage organizations, tenants, members, sign-in, protection, certificates and compliance in the opngw console.
updated: 2026-12-04
audience: administrators
tags: [overview, console, administration]
---

This area is for the people who run an opngw organization or tenant in the console: they decide
who has access, how people sign in, how APIs are protected, which certificates are issued and how
long data is kept. Installing and running opngw itself is covered in the
[self-hosting area](../self-hosting/index.md); building and deploying applications in the
[developers area](../developers/index.md).

If you are new to opngw, read [Concepts](../get-started/concepts.md) first.

## Organization and access

- [Organizations and tenants](tenants-and-organizations.md): the two levels of the tenancy model,
  what each one owns, data regions, and deleting an organization.
- [Members and roles](members-and-roles.md): organization and tenant roles, invitations, verified
  domains and console sign-in.
- [Console single sign-on with SAML 2.0](saml.md): connect Entra ID, Okta, Keycloak or another
  SAML identity provider to the console.
- [Provisioning with SCIM 2.0](scim.md): let the identity provider create and deactivate console
  members.
- [Mobile app](mobile-app.md): sign in to the opngw app and choose notifications.
- [Usage and billing](usage-and-billing.md): metering, plans, Stripe or Mollie, invoices and dunning.

## Sign-in for your applications

- [User directories](user-directories.md): sign-in pages on your own domain, organizations, roles,
  multi-factor sign-in, groups, profile attributes and external OpenID Connect providers.

## Protection

- [Firewall and WAF](firewall-waf.md): managed WAF rules, custom rules and lists, rate limits,
  quotas, bot and spam protection, and request validation.

## Certificates

- [Certificates](certificates.md): public certificates for your hosts through ACME, and target and
  client certificates from the tenant CA.
- [Internal ACME server](internal-acme.md): let targets renew their own certificates with certbot,
  lego or any other ACME client.

## Data and compliance

- [Audit log and data retention](audit-and-retention.md): live view, traffic log, audit log with
  offline verification, retention periods and data subject requests.
- [Log export](log-export.md): send traffic logs, security events and audit records to webhooks,
  syslog or OpenTelemetry.
- [Moving a tenant](tenant-export.md): export a tenant into an encrypted archive and import it
  elsewhere.
