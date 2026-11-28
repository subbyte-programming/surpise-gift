# Final Video Workflow

The browser prepares an ordered edit manifest; it does not render video. Rendering is a local workstation task so long-running FFmpeg work never runs inside an Express/Vercel request.

## Admin workflow

1. Approve the memories that may appear in the final film.
2. In **Final Memory Studio**, select approved images and videos, order the clips, add captions, set durations/transitions, and write the opening and closing messages.
3. Save the timeline draft and export the local-render manifest JSON.
4. Download each selected approved asset from the private admin media links. Place the files under a `clips` directory and rename them to the `localFile` names in the manifest.
5. Add an optional `musicFile` path to the manifest only for original or properly licensed audio.
6. Render locally:

   ```powershell
   node server/scripts/render-final-film.js .\our-beautiful-secret-journey-manifest.json .\rendered\final-film.mp4
   ```

7. Review the MP4 locally. In the admin studio, upload the rendered MP4 (maximum 100 MB), preview it, and publish the private reveal.
8. The publish endpoint requires a non-empty timeline, an approved rendered video, and every journey stage completed. Recipients can retrieve the film only after publication. Editing and saving the timeline clears its published state until the new render is uploaded and published.

## Renderer behavior and input

The script uses the locally installed `ffmpeg` and `ffprobe` commands. Set `FFMPEG_PATH` and `FFPROBE_PATH` if they are not on `PATH`. It accepts 1–50 local clips; each clip must be an image or video with a duration from 1 to 120 seconds and an optional `fade` or `cut` transition. It produces a 1280×720, 30 fps H.264 MP4 with opening/closing cards and captions. An optional background music file is mixed quietly and encoded as AAC. Source-video audio is not retained.

Example manifest shape:

```json
{
  "title": "Our Beautiful Journey",
  "openingMessage": "Every journey begins with a single moment...",
  "endingMessage": "Every chapter brought us here.",
  "musicFile": "./music/original-track.mp3",
  "timeline": [
    {
      "localFile": "./clips/clip-01.mp4",
      "resourceType": "video",
      "title": "A favorite moment",
      "caption": "The day everything changed",
      "durationSeconds": 8,
      "transition": "fade"
    },
    {
      "localFile": "./clips/clip-02.jpg",
      "resourceType": "image",
      "title": "A little reminder",
      "caption": "",
      "durationSeconds": 6,
      "transition": "cut"
    }
  ]
}
```

The exported manifest contains local file paths, not Cloudinary delivery URLs. Download assets only through the authenticated admin links. Keep the output below the app's 100 MB upload limit.

## Privacy and deployment

- Original assets remain authenticated Cloudinary media; the admin API checks journey ownership and approval before allowing local downloads.
- Final-film uploads use a server-issued authenticated Cloudinary signature and are confirmed against Cloudinary's resource metadata, including video duration.
- The recipient API requires a verified session, every stage complete, a published timestamp, and an approved video asset. Unpublished final videos are not added to the recipient gallery.
- Rendering is intentionally not configured as a Vercel function. No production deployment was performed as part of this workflow.

## Verification performed

A generated-only render used one synthetic video, one synthetic still image, and a synthetic audio tone. FFprobe verified a 12-second 1280×720 H.264/AAC MP4. A separate generated 3-second MP4 was uploaded through the real signed Cloudinary flow, confirmed by the API with duration metadata, retrieved via the private recipient delivery URL, and checked by FFprobe. The synthetic Cloudinary asset and Atlas records were removed; no user media was used.
