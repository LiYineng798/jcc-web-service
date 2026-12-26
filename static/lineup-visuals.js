const UI_ROOT = "/static/tools/lineup-simulator/ui";
// Tier 4 keeps Bg_Colorful's colors on the rounded silhouette of pc-gold.png.
const TRAIT_FRAMES = ["pc-gray.png", "pc-bronze.png", "pc-silver.png", "pc-gold.png", "prismatic-rounded.png"];
const STAR_IMAGES = ["hex-stars-1.png", "stars-silver-2.png", "stars-gold-3.png", "hero-star-4.png"];

function lineupTraitFrame(styleIndex) {
  // The PC client maps unique traits (tier 5) to Bg_Orange_pc.
  const file = styleIndex === "unique" ? "pc-orange.png" : TRAIT_FRAMES[styleIndex] || TRAIT_FRAMES[0];
  return `${UI_ROOT}/${file}`;
}

function costColor(cost) {
  const tier = Number(cost);
  return `var(--cost-${[1, 2, 3, 4, 5, 7].includes(tier) ? tier : 5})`;
}

function unitCostFrame(cost) {
  const tier = Number(cost);
  if (tier === 6 || tier === 7) {
    return '<span class="lineup-cost-frame lineup-cost-frame-drawn" aria-hidden="true"></span>';
  }
  if (!Number.isInteger(tier) || tier < 1 || tier > 5) return "";
  return `<img class="lineup-cost-frame" src="${UI_ROOT}/hex-frame-${tier}.png" alt="" draggable="false" />`;
}

// Removing a failed frame restores the portrait's original CSS cost border.
function restoreCostBorder(event) {
  if (event.target.classList.contains("lineup-cost-frame")) event.target.remove();
}

function unitStarIcons(stars) {
  const file = STAR_IMAGES[stars - 1] || STAR_IMAGES[0];
  const image = `<img src="${UI_ROOT}/${file}" draggable="false" alt="">`;
  // The first three assets are complete rows. The green asset is a single star.
  return `<span class="lineup-stars" data-stars="${stars}" aria-hidden="true">${stars === 4 ? image.repeat(4) : image}</span>`;
}
