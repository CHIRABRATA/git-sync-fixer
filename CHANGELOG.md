# Change Log

All notable changes to the "git-sync-fixer" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [0.0.5] - 2026-06-03

### Improved
- Removed redundant `onCommand:*` activation events (VS Code generates these automatically)
- Cleaned up package.json activation events for better performance
- Added keywords metadata for better discoverability

### Performance
- Optimized extension activation to only use `onStartupFinished` event
- Reduced unnecessary event listeners on startup

## [0.0.4] - Previous

- Earlier release

## [Unreleased]

- Initial release