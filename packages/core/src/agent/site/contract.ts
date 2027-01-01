import { ProjectSpecification, SiteFeature } from '../../types.js';
import { colorHex, colourName } from '../colours.js';
import { pageTitle } from '../spec.js';
import { DesignTokens, designTokens } from './stylesheet.js';

/**
 * The agreement every generated file is written against. HTML, CSS and JavaScript are produced in
 * separate model calls, so names that must match across files are fixed here instead of being left
 * for a small model to remember. Browser QA observes the resulting behaviour, not these names.
 */
export interface FeatureContract {
  /** Markup the owning page must contain. */
  html: string;
  /** Working example the script may adapt. */
  js: string;
  /** Element ids that must exist on the page that owns the feature. */
  ids: string[];
}

export const FEATURE_CONTRACTS: Partial<Record<SiteFeature, FeatureContract>> = {
  contact_form: {
    html: `A <form id="contact-form" novalidate> with a <label> for each field: <input id="name" name="name" type="text" required>, <input id="email" name="email" type="email" required>, <textarea id="message" name="message" required></textarea>, then <button type="submit" class="btn">Send Message</button> and, inside the form after the button, <p id="form-status" role="status" aria-live="polite"></p>. Do not add an action attribute.`,
    ids: ['contact-form', 'form-status'],
    // Covers every enquiry form on the site: models like to add a second, shorter one to the home page.
    js: `document.querySelectorAll('form').forEach((form) => {
  if (!form.querySelector('input[type="email"], textarea')) return;
  let status = form.querySelector('[role="status"]');
  if (!status) {
    status = document.createElement('p');
    status.setAttribute('role', 'status');
    form.appendChild(status);
  }
  const show = (text, ok) => { status.textContent = text; status.className = ok ? 'form-success' : 'form-error'; };
  form.noValidate = true;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const fields = Array.from(form.elements).filter((el) => el.matches('input, textarea, select') && !/^(submit|button|hidden|reset|checkbox|radio)$/.test(el.type));
    if (fields.some((el) => !el.value.trim() && (el.required || /name|email|message/i.test(el.name + el.id)))) return show('Please fill in every required field.', false);
    if (fields.some((el) => el.type === 'email' && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(el.value.trim()))) return show('Please enter a valid email address.', false);
    form.reset();
    show(form.dataset.thanks || 'Thank you. Your message has been received.', true);
  });
});`,
  },
  product_catalogue: {
    html: `A <div id="products" class="product-grid"> holding one <article class="product-card" data-id="p1" data-name="Linen Shirt" data-price="45.00" data-category="tops"> per product (unique data-id, realistic name and price, lower-case data-category), each with an <img>, <h3>, <p class="price">$45.00</p> and <button type="button" class="btn add-to-cart">Add to Cart</button>. Write every product out in the HTML; do not generate them with JavaScript.`,
    ids: ['products'],
    js: '',
  },
  category_filter: {
    html: `Above the products, <div class="filters"> with <button type="button" class="filter-btn active" data-filter="all">All</button> and one <button type="button" class="filter-btn" data-filter="CATEGORY"> per category. Every data-filter value must equal a data-category value used by at least one product, and there must be at least 2 categories.`,
    ids: [],
    js: `document.querySelectorAll('.filter-btn').forEach((button) => {
  button.addEventListener('click', () => {
    const wanted = button.dataset.filter;
    document.querySelectorAll('.filter-btn').forEach((b) => b.classList.toggle('active', b === button));
    document.querySelectorAll('.product-card').forEach((card) => {
      card.style.display = wanted === 'all' || card.dataset.category === wanted ? '' : 'none';
    });
  });
});`,
  },
  shopping_cart: {
    html: `On the same page as the products, an always visible <section id="cart" class="cart"> with <h2>Your Cart (<span id="cart-count">0</span>)</h2>, <ul id="cart-items" class="cart-items"></ul>, <p>Total: $<span id="cart-total">0.00</span></p>. Leave the list empty; the script fills it.`,
    ids: ['cart', 'cart-count', 'cart-items', 'cart-total'],
    js: `const cart = [];
const cartList = document.getElementById('cart-items');
function renderCart() {
  if (!cartList) return;
  cartList.innerHTML = '';
  cart.forEach((item) => {
    const li = document.createElement('li');
    li.className = 'cart-item';
    const label = document.createElement('span');
    label.textContent = item.name + ' × ' + item.qty + ' = $' + (item.price * item.qty).toFixed(2);
    const button = (text, cls, onClick) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = cls; b.textContent = text;
      b.addEventListener('click', onClick);
      return b;
    };
    li.append(
      label,
      button('-', 'qty-minus', () => changeQty(item.id, -1)),
      button('+', 'qty-plus', () => changeQty(item.id, 1)),
      button('Remove', 'remove-item', () => changeQty(item.id, -item.qty)),
    );
    cartList.appendChild(li);
  });
  document.getElementById('cart-count').textContent = String(cart.reduce((n, i) => n + i.qty, 0));
  document.getElementById('cart-total').textContent = cart.reduce((sum, i) => sum + i.price * i.qty, 0).toFixed(2);
}
function changeQty(id, by) {
  const index = cart.findIndex((i) => i.id === id);
  if (index < 0) return;
  cart[index].qty += by;
  if (cart[index].qty <= 0) cart.splice(index, 1);
  renderCart();
}
document.querySelectorAll('.add-to-cart').forEach((button) => {
  button.addEventListener('click', () => {
    const { id, name, price } = button.closest('.product-card').dataset;
    const existing = cart.find((i) => i.id === id);
    if (existing) existing.qty += 1;
    else cart.push({ id, name, price: Number(price), qty: 1 });
    renderCart();
  });
});`,
  },
  checkout: {
    html: `Inside #cart, <button type="button" id="checkout-btn" class="btn">Checkout</button> followed by <p id="checkout-message" role="status" aria-live="polite"></p>.`,
    ids: ['checkout-btn', 'checkout-message'],
    js: `const checkoutButton = document.getElementById('checkout-btn');
if (checkoutButton) {
  checkoutButton.addEventListener('click', () => {
    const message = document.getElementById('checkout-message');
    if (cart.length === 0) { message.textContent = 'Your cart is empty.'; return; }
    const total = document.getElementById('cart-total').textContent;
    cart.length = 0;
    renderCart();
    message.textContent = 'Thank you! Your order of $' + total + ' is confirmed (demonstration only).';
  });
}`,
  },
  todo_list: {
    html: `<form id="todo-form"> with <input id="todo-input" type="text" aria-label="New task" placeholder="Add a task"> and <button type="submit" id="add-btn" class="btn">Add</button>, then <ul id="todo-list"></ul>. Leave the list empty; the script fills it.`,
    ids: ['todo-form', 'todo-input', 'todo-list'],
    js: `const todoForm = document.getElementById('todo-form');
const todoInput = document.getElementById('todo-input');
const todoList = document.getElementById('todo-list');
let todos = JSON.parse(localStorage.getItem('todos') || '[]');
function renderTodos() {
  todoList.innerHTML = '';
  todos.forEach((todo) => {
    const li = document.createElement('li');
    li.className = todo.done ? 'todo-item done' : 'todo-item';
    const box = document.createElement('input');
    box.type = 'checkbox'; box.checked = todo.done;
    box.addEventListener('change', () => { todo.done = box.checked; save(); });
    const text = document.createElement('span');
    text.textContent = todo.text;
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'delete-btn'; del.textContent = 'Delete';
    del.addEventListener('click', () => { todos = todos.filter((t) => t.id !== todo.id); save(); });
    li.append(box, text, del);
    todoList.appendChild(li);
  });
}
function save() { localStorage.setItem('todos', JSON.stringify(todos)); renderTodos(); }
todoForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = todoInput.value.trim();
  if (!text) return;
  todos.push({ id: Date.now() + '-' + todos.length, text, done: false });
  todoInput.value = '';
  save();
});
renderTodos();`,
  },
};

const NAV_TOGGLE_JS = `const menuToggle = document.getElementById('menu-toggle');
const siteNav = document.getElementById('site-nav');
if (menuToggle && siteNav) {
  menuToggle.addEventListener('click', () => {
    const open = siteNav.classList.toggle('open');
    menuToggle.setAttribute('aria-expanded', String(open));
  });
}`;

/** Adds the menu behaviour to a script that leaves it out. Scoped, so it cannot clash with other names. */
export function ensureMenuScript(js: string, plan: SitePlan): string {
  if (!plan.menu || js.includes('menu-toggle')) return js;
  return `${js.trimEnd()}\n\n(() => {\n${NAV_TOGGLE_JS.split('\n').map((l) => `  ${l}`).join('\n')}\n})();\n`;
}

export interface SitePlan {
  pages: string[];
  css: string;
  js: string;
  /** Which page owns each feature. */
  owner: Partial<Record<SiteFeature, string>>;
  palette: Array<{ name: string; hex: string }>;
  siteName: string;
  /** Colours, type and corners for this site. */
  design: DesignTokens;
  /** Everything the user wrote about the project, in lower case. */
  requested: string;
  otherFiles: string[];
  /** The header has a menu that closes on a phone. */
  menu: boolean;
  /** The menu also leads to sections of the home page, as in the design the site follows. */
  sectionLinks: boolean;
}

export function planSite(spec: ProjectSpecification): SitePlan {
  const pages = spec.requiredPages.length > 0 ? spec.requiredPages : ['index.html'];
  const pick = (re: RegExp) => pages.find((p) => re.test(p)) ?? pages[0];
  const owner: SitePlan['owner'] = {};
  for (const f of spec.features) {
    owner[f] = f === 'contact_form' ? pick(/contact|book|reserv|register|enquir/i) : /product|cart|checkout|filter/.test(f) ? pick(/product|shop|store|collection|menu/i) : pages[0];
  }
  const palette = spec.colors.map((name) => ({ name: colourName(name), hex: colorHex(name) ?? '' })).filter((c) => c.hex);
  const siteName = spec.projectName || defaultName(spec);
  const requested = spec.statements.join(' ').toLowerCase();
  return {
    pages,
    css: spec.requiredFiles.find((f) => /\.css$/i.test(f)) ?? 'style.css',
    js: spec.requiredFiles.find((f) => /\.js$/i.test(f)) ?? 'script.js',
    owner,
    palette,
    siteName,
    design: designTokens({ palette, siteName, requested, purpose: spec.purpose || (spec.features.includes('todo_list') ? 'app' : spec.objective), preferences: spec.visualDesignPreferences, look: spec.design && { ...spec.design.colours, bar: spec.design.bar, serif: spec.design.serif, square: spec.design.square } }),
    requested,
    otherFiles: spec.requiredFiles.filter((f) => !/\.(?:html?|css|js|svg|png|jpe?g|webp)$/i.test(f)),
    menu: pages.length > 1 || Boolean(spec.design?.navigation.length || (spec.design && spec.features.includes('shopping_cart'))),
    sectionLinks: Boolean(spec.design),
  };
}

function defaultName(spec: ProjectSpecification): string {
  if (spec.features.includes('todo_list')) return 'Task List';
  const purpose = (spec.purpose || 'My Website').replace(/\b(?:e-?commerce|online\s+(?:store|shop))\b/i, 'Shop');
  return purpose.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 40);
}

export function featuresOn(plan: SitePlan, page: string): SiteFeature[] {
  return (Object.keys(plan.owner) as SiteFeature[]).filter((f) => plan.owner[f] === page);
}

export function requiredIds(plan: SitePlan, page: string): string[] {
  return featuresOn(plan, page).flatMap((f) => FEATURE_CONTRACTS[f]?.ids ?? []);
}

/** Links to every page. `sections` are links to parts of the home page; they follow the link to it. */
export function navMarkup(plan: SitePlan, active: string, sections: string[] = []): string {
  if (plan.pages.length < 2) return '';
  const [home, ...others] = plan.pages.map((p) => `<a href="${p}"${p === active ? ' aria-current="page"' : ''}>${pageTitle(p)}</a>`);
  return [home, ...sections, ...others].join('\n        ');
}

/** Reference code for the behaviours this site needs, in dependency order. */
export function referenceScript(plan: SitePlan, features: SiteFeature[]): string {
  const order: SiteFeature[] = ['category_filter', 'shopping_cart', 'checkout', 'contact_form', 'todo_list'];
  return [
    plan.menu ? NAV_TOGGLE_JS : '',
    ...order.filter((f) => features.includes(f)).map((f) => FEATURE_CONTRACTS[f]?.js ?? ''),
  ].filter(Boolean).join('\n\n');
}
