/* global document, window, IntersectionObserver, matchMedia */
const root = document.documentElement;
const menu = document.querySelector('.menu');
const nav = document.querySelector('nav');
const motion = document.querySelector('.motion');
const scene = document.querySelector('.scene');
const modes = document.querySelectorAll('[data-mode]');
const trace = document.querySelector('.trace');
const choices = document.querySelector('.decision');
const outcome = document.querySelector('.outcome');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function animate() {
  return !reduced.matches && !root.classList.contains('still');
}

function toggleMotion() {
  const paused = root.classList.toggle('still');
  const label = paused ? 'Play animations' : 'Pause animations';
  motion.setAttribute('aria-label', label);
  motion.title = label;
}
motion.hidden = false;
motion.addEventListener('click', toggleMotion);

function toggleMenu(open) {
  nav.classList.toggle('open', open);
  menu.setAttribute('aria-expanded', String(open));
}
const compact = matchMedia('(max-width: 800px)');
const github = document.querySelector('.github');
function arrangeNav() {
  toggleMenu(false);
  if (compact.matches) nav.append(github);
  else menu.before(github);
}
compact.addEventListener('change', arrangeNav);
arrangeNav();
menu.hidden = false;
menu.addEventListener('click', () => {
  const open = !nav.classList.contains('open');
  toggleMenu(open);
  if (open) nav.querySelector('a').focus({preventScroll:true});
});
nav.addEventListener('click', () => toggleMenu(false));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && nav.classList.contains('open')) {
    toggleMenu(false);
    menu.focus();
  }
});
root.classList.add('ready');

const results = {
  monitor: ['Attempt observed', 'The request continues. Delivery is unknown.'],
  warn: ['Allow this request?', 'Choose how to respond to this match.'],
  strict: ['Page reports a stop', 'Strict tried to stop this request. It may break a site feature.'],
  cancel: ['You chose to cancel', 'The page reports a stop. Delivery is unverified.'],
  allow: ['You allowed this request', 'The request continues. Delivery is unknown.']
};
function simulate(key) {
  const mode = (key === 'cancel' || key === 'allow') ? 'warn' : key;
  for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  trace.dataset.state = mode;
  choices.hidden = key !== 'warn';
  outcome.firstElementChild.textContent = results[key][0];
  outcome.lastElementChild.textContent = results[key][1];
  if (mode !== key) document.querySelector('[data-mode=warn]').focus({preventScroll:true});
  if (animate()) {
    outcome.animate([{opacity:0, transform:'translateY(7px)'}, {opacity:1, transform:'none'}], {duration:280});
  }
}
for (const button of modes) button.addEventListener('click', () => simulate(button.dataset.mode));
for (const button of choices.children) button.addEventListener('click', () => simulate(button.value));

if ('IntersectionObserver' in window) {
  const show = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      if (animate()) entry.target.classList.add('arrive');
      show.unobserve(entry.target);
    }
  }, {rootMargin:'0px 0px -4% 0px'});
  document.querySelectorAll('[data-reveal]').forEach(el => show.observe(el));
  const idle = new IntersectionObserver(([entry]) => root.classList.toggle('rest', !entry.isIntersecting));
  idle.observe(scene);
}
