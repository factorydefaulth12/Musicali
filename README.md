# Acoulys 🎧

**Make it. Loop it. Share it.**

Acoulys is a gender-neutral, short-video and music-discovery social experience inspired by the playful creator culture of early short-form video apps. The visual direction uses bold coral, violet, and teal, quick discovery, sounds, and creator-led expression without copying another platform's name or branding.

## Public website

- GitHub Pages: https://factorydefaulth12.github.io/Musicali/
- Repository: https://github.com/factorydefaulth12/Musicali

The site is published from this repository through GitHub Pages. It is an early-stage web app, not yet a listing in Google Play or Apple's App Store.

## Install on a device

The site includes a web-app manifest and service worker for supported browsers. Open the public website over HTTPS and use the browser's **Install app** or **Add to Home Screen** option when available. Install prompts vary by browser and device.

## Sign-in

The entry screen uses an email address and a one-time sign-in link through Supabase Auth. The Supabase project's email provider, allowed redirect URLs, and delivery settings must be enabled and correctly configured. A successful GitHub Pages deployment alone does not prove email delivery is configured.

## Current functionality and limits

- The front end includes a responsive discovery feed, creator-style cards, a camera/media studio, and local media/profile features.
- Signed-in users can publish public text, photo, video, and audio posts to a shared feed. Likes, follows, comments, and unique-account post views use Supabase.
- Unpublished drafts and some profile customisations remain local to the browser; they do not sync across devices.
- Direct messages are stored in Supabase and restricted to mutual-follow friends. Group chats require at least 3 and allow up to 30 total participants.
- Communities support public/private spaces, membership roles, text and announcement channels, and persistent channel messages. Private-community invitations and richer moderation tools remain future work.
- Some profile customisations and unpublished drafts remain local to the browser; they do not sync across devices.

## Run locally

Open `index.html` in a modern browser or serve the folder through a local static web server. Camera and microphone features require HTTPS or localhost and browser permission.

## Deployment

The included GitHub Actions Pages workflow deploys the repository root. Review the Actions tab for the latest build/deployment status.

## Backend notes

See `backend/README.md`, `backend/supabase-schema.sql`, and `backend/friends-groups-communities.sql` for the backend foundation and messaging/community schema. Never put a Supabase service-role key or any other secret in client-side code.
