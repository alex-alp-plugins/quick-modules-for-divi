# ALP Quick Modules for Divi

**Favorites, Recent, and Divi Components right where you build.**

ALP Quick Modules for Divi is a lightweight, completely free productivity plugin for **Divi 5**. It adds your favorite and recently used modules and Components directly to the Divi module picker for faster access.

[![Latest Version](https://img.shields.io/github/v/tag/alex-alp-plugins/quick-modules-for-divi?sort=semver&label=Version)](https://github.com/alex-alp-plugins/quick-modules-for-divi/releases/latest)

## What's new in 1.0.12

- **WordPress 7.2 compatibility:** checked against release candidates; the maintainer tested functionality with Divi 5.19.1 and 5.20.1. Recheck against the final WordPress 7.2 release when available.
- Keeps favorite-star icons aligned with module tiles, including fast scrolling and confirmation messages.
- Preserves Divi's native modal width, New Row and Add From Library workflows.
- Validates and sanitizes Favorites/Recent AJAX JSON inputs without erasing valid saved preferences.
- Retains per-user preferences and Components' stable identities with no data migration.
- Ships a lean WordPress.org package. Locale-specific translation catalogs are maintained in source but excluded from directory deployment to avoid redundant bundled translations.

Current plugin version: **1.0.12**.

## Features

- Favorite your most-used Divi modules and Components.
- Access recently used modules and Components instantly.
- Reorder Favorites with drag and drop.
- Insert modules and Components directly from Favorites and Recent.
- Per-user preferences.
- Visual Builder and Theme Builder support.
- Automatic Light Mode and Dark Mode styling.
- Responsive module-picker behavior.
- Cross-language matching for native Divi modules.
- Support for third-party Divi modules shown in the picker.
- No custom database tables.
- No tracking, telemetry, or external API dependency.
- No plugin assets loaded on the public frontend.

## Requirements

- WordPress 6.5 or newer (tested up to 7.2 RC)
- PHP 7.4 or newer
- Divi 5
- Divi 5.15+ for Divi Components support

## Installation

1. Install **ALP Quick Modules for Divi** from the WordPress Plugin Directory, or upload the release ZIP.
2. Activate the plugin.
3. Open the Divi 5 Visual Builder or Theme Builder.
4. Open the module picker.
5. Use the star icons to add modules or Components to Favorites. Recently inserted items appear automatically under Recent.

No configuration page is required.

## Privacy

The plugin works locally inside WordPress. Favorite and recent item data is stored as WordPress user metadata in the site's own database. It does not send analytics or telemetry and does not communicate with third-party services.

Stored preferences can be erased through WordPress privacy tools and are removed when the plugin is deleted. Deactivation preserves preferences.

## Version history

### 1.0.12

WordPress 7.2 RC / Divi 5.19.1 & 5.20.1 compatibility, fixed star alignment on scroll, sanitized AJAX preferences, and translation-package cleanup.

### 1.0.11

Corrected favorite-star alignment during fast scrolling.

### 1.0.10

Fixed confirmation-message layout shifts and overlay positioning.

### 1.0.9

Divi 5.20 modal cleanup compatibility improvement.

### 1.0.8

Divi 5.19.1 active-picker-tab state compatibility fallback.

### 1.0.7

WordPress 7.2 preparation and input validation hardening.

### 1.0.6

Divi 5.15 Components support plus compatibility fixes for Add From Library sizing and Favorite-star overlay containment.

### 1.0.5

Improved nested picker positioning, draggable modal support, privacy eraser support, DOM-safe icon rendering, and translation refinements.

### 1.0.4

Stability, localization, translated-interface support, and Divi 5.11 compatibility improvements.

### 1.0.3

Improved translated Divi interfaces and cross-language module matching.

### 1.0.2

Fixed Quick Modules controls appearing inside normal Divi settings panels.

### 1.0.1

Added internationalization and responsive improvements.

### 1.0.0

Initial public release.

## Reviews

If Quick Modules makes your Divi workflow easier, please consider leaving an [honest, optional review on WordPress.org](https://wordpress.org/support/plugin/alp-quick-modules-for-divi/reviews/#new-post). Your feedback helps other Divi users discover the plugin. Thank you!

## License

GNU General Public License v2.0 or later. See `LICENSE.txt`.

## Trademark notice

ALP Quick Modules for Divi is an independent third-party plugin created by **ALP Plugins**. It is not affiliated with, endorsed by, or sponsored by Elegant Themes. Divi is a trademark of Elegant Themes, Inc.
