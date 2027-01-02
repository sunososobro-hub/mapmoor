# What the next cut has that the live map does not, for compare.mjs and sizes.mjs (map.yml, map-compare.yml). Sourced by both.
# Once the live map has it, compare.mjs takes no notice of it any more: empty this when something else becomes new.
NEW_KEYS=highways/ref,highways/name,highways/sidewalk,highways/sidewalk:both,highways/sidewalk:left,highways/sidewalk:right
NEW_LAYERS=landUse,lodging,crossing,retainingWall,gate,worship,park,kerbPaint
NEW_GROUPS=(
  --group '路名、編號=highways/ref,highways/name'
  --group '人行道=highways/sidewalk,highways/sidewalk:both,highways/sidewalk:left,highways/sidewalk:right'
  --group '土地用途=landUse'
  --group '旅宿=lodging'
  --group '斑馬線=crossing'
  --group '內陸擋土牆=retainingWall'
  --group '大門=gate'
  --group '廟、教堂=worship'
  --group '公園=park'
  --group '紅線、黃線=kerbPaint'
)
