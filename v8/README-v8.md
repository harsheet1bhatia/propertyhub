# PropertyHub v8

## Install
1. Is folder ko project root me rakho, phir: `node apply-v8.mjs`
2. `npm run dev` se check karo, phir deploy.

## Backup setup (Google Drive + Sheet)  — ek baar
1. script.google.com > New project > `backup-apps-script.gs` paste karo, `SECRET` badlo.
2. Deploy > New deployment > Web app > Execute as: Me, Access: Anyone > URL copy karo.
3. `.env` (aur Vercel > Settings > Environment Variables) me:
   VITE_BACKUP_URL=<web app /exec URL>
   VITE_BACKUP_KEY=<wahi SECRET>
4. Redeploy. Purana data ek baar bhejne ke liye admin me "Backup to Drive" dabao.

## Cloudinary (speed ke liye, 1 min ka kaam)
Settings > Upload > Upload presets > apna preset > Eager transformations:
- `f_mp4,vc_h264,q_auto:eco,w_960,c_limit`   (videos)
- `f_jpg,q_auto:good,w_1600`                 (photos)
Isse share ke liye chhoti copy upload ke time hi ban jati hai.
