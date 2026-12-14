#!/usr/bin/env bash
# Lighthouse on the local site, one browser at a time. bash scripts/lh.sh [name path preset]...   (needs npm start)
cd "$(dirname "$0")/.." && mkdir -p shots/lh
export CHROME_PATH="${CHROME_PATH:-C:/Program Files/Google/Chrome/Application/chrome.exe}"
set -- ${@:-home-desktop / desktop home-mobile / mobile app-desktop /app desktop app-mobile /app mobile verify-desktop /verify desktop verify-mobile /verify mobile docs-desktop /docs desktop docs-mobile /docs mobile status-desktop /status desktop status-mobile /status mobile manifesto-desktop /manifesto desktop manifesto-mobile /manifesto mobile}
while [ $# -ge 3 ]; do
  preset=""; [ "$3" = desktop ] && preset="--preset=desktop"
  node node_modules/lighthouse/cli/index.js "http://127.0.0.1:5490$2" --only-categories=performance,accessibility,best-practices,seo $preset --output=json --output-path=shots/lh/$1.json --chrome-flags="--headless=new" --quiet >/dev/null 2>shots/lh/$1.err
  node -e '
const r=require("./shots/lh/"+process.argv[1]+".json"),a=r.audits,c=r.categories,s=k=>Math.round(c[k].score*100),d=k=>a[k].displayValue;
console.log(process.argv[1].padEnd(17),"perf",s("performance"),"a11y",s("accessibility"),"bp",s("best-practices"),"seo",s("seo"),"| FCP",d("first-contentful-paint"),"| LCP",d("largest-contentful-paint"),"| TBT",d("total-blocking-time"),"| CLS",d("cumulative-layout-shift"),"| SI",d("speed-index"));
for(const k in c)for(const ref of c[k].auditRefs){const x=a[ref.id];if(ref.weight>0&&x.score!==null&&x.score<0.9)console.log("    below 0.9:",ref.id,x.displayValue||"")}
' "$1"
  shift 3
done
