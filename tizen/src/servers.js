import { circleCategories } from './circle.js';

/** The nine DHAKA-FLIX sections, then CircleFTP's; identical to the Android app (Servers.kt). */
export const categories = [
  { id: 'english', name: 'English Movies', url: 'http://172.16.50.7/DHAKA-FLIX-7/English%20Movies/' },
  { id: 'english1080', name: 'English Movies 1080p', url: 'http://172.16.50.14/DHAKA-FLIX-14/English%20Movies%20%281080p%29/' },
  { id: 'imdb250', name: 'IMDb Top 250', url: 'http://172.16.50.14/DHAKA-FLIX-14/IMDb%20Top-250%20Movies/' },
  { id: 'hindi', name: 'Hindi Movies', url: 'http://172.16.50.14/DHAKA-FLIX-14/Hindi%20Movies/' },
  { id: 'south', name: 'South Indian Hindi Dubbed', url: 'http://172.16.50.14/DHAKA-FLIX-14/SOUTH%20INDIAN%20MOVIES/Hindi%20Dubbed/' },
  { id: 'series', name: 'TV & Web Series', url: 'http://172.16.50.12/DHAKA-FLIX-12/TV-WEB-Series/', isSeries: true },
  { id: 'anime', name: 'Anime & Cartoon', url: 'http://172.16.50.10/DHAKA-FLIX-10/Anime%20%26%20Cartoon%20TV%20Series/', isSeries: true },
  { id: 'korean', name: 'Korean TV & Web Series', url: 'http://172.16.50.14/DHAKA-FLIX-14/KOREAN%20TV%20%26%20WEB%20Series/', isSeries: true },
  { id: 'animation', name: 'Animation Movies', url: 'http://172.16.50.14/DHAKA-FLIX-14/Animation%20Movies/' },
].concat(circleCategories);

/** Tests and the browser preview swap in a local fake server. */
export function setCategories(list) { categories.splice(0, categories.length, ...list); }

export function categoryFor(url) {
  const u = url.toLowerCase();
  return categories.filter((c) => (c.roots || []).concat(c.url).some((r) => u.indexOf(r.toLowerCase()) === 0))[0] || null;
}

/** The real folders behind a category that is spread over several servers, else null. */
export function rootsOf(url) {
  const c = categories.filter((x) => x.roots && x.roots.length > 1 && x.url === url)[0];
  return c ? c.roots : null;
}
