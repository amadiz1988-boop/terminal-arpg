// The admin console has no player state stream. Errors still go through the shared
// player reporter; an empty token is admitted only while no tab holds a character.
// External classic script: script-src 'self' refuses the same two lines inline.
window.__webExperienceTelemetryConfig = { enabled: true, eligible: true };
window.stateWriter = { token() { return ''; }, isCurrent() { return true; } };
