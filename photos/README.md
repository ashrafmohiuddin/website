# Photos

One folder, one command.

```
photos/
  Done/            drop finished edits here (stays on your Mac, never committed)
  photos.json      title, alt text, category and tags for each photo
  publish.mjs      the script
  r2.env           your R2 keys (never committed; copy r2.env.example)
images/web/        small web copies the gallery grid loads (committed)
data/photos.manifest.json   what photography.html reads (committed)
R2 bucket full/    watermarked high-res copies the lightbox opens
```

## Add photos

1. Export from Lightroom into `photos/Done/`.
2. From the website folder run:

   ```bash
   node photos/publish.mjs
   ```

3. New files get an entry in `photos/photos.json` with a title made from the filename. Change the title, category and tags there, then run the script again (it only rebuilds what changed).
4. Commit and push; Netlify deploys:

   ```bash
   git add images/web data/photos.manifest.json photos/photos.json && git commit -m "Add photos" && git push
   ```

Gallery order is the order in `photos/photos.json`. To remove a photo, delete it from `Done/` and run the script: its web copy and its R2 copy are removed too.

## What the script makes

| Copy | Size | Where | Used for |
| --- | --- | --- | --- |
| Web | 1600 px long edge, WebP, about 100 to 200 KB | `images/web/` in Git | the grid, and shown instantly when you click |
| Full | up to 3840 px, JPEG, "© Ashraf Mohiuddin" watermark, copyright note in the file | R2 `full/` on img.sashraf.in | swaps in over the web copy in the lightbox |

File names carry a short hash of the photo, so a re-edit gets a new name and browsers never show a stale cached copy. R2 copies are uploaded with a one-year cache header.

Hovering a photo starts loading its full copy, and the lightbox preloads the next and previous ones, so clicking feels instant.

## One-time setup

```bash
brew install imagemagick awscli
cp photos/r2.env.example photos/r2.env   # then fill in the four values
```

Create the key in Cloudflare: R2, Manage R2 API Tokens, Create token, "Object Read & Write", limited to the photo bucket.

`node photos/publish.mjs --local` skips R2 (the lightbox then shows the web copy).

## Old R2 files

`node photos/clean-r2.mjs` lists everything in the bucket outside `full/` (the old `photos/`, `photos-previews/`, `photos-watermarked/` copies). Add `--yes` to delete them.
