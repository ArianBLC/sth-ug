/*
 * LAB-245 / LAB-534: Paligo search UI, built on Pagefind's Search API.
 *
 * Pagefind ships a search engine (pagefind/pagefind.js) and a ready-made
 * widget on top of it (pagefind/pagefind-ui.js). We use only the engine and
 * render the results ourselves, styled by css/html5.pagefind.search.css.
 *
 * Pagefind only works when the output is served from a web server (any origin,
 * incl. http://localhost). Opened by double-clicking the file (file://) the
 * browser blocks Pagefind's fetch() of its index, so search returns nothing.
 *
 * NOTE: the "#topic-content" id below is shared with the help-center page
 * template (html5-2.page.xsl), the classic page template (html5.page.xsl), and
 * the indexer's root selector (Paligo\Output\Search\PagefindIndexer::ROOT_SELECTOR).
 * Pagefind is help-center only, so it scopes against the html5-2.page.xsl one.
 * Keep them in sync.
 *
 * MULTILINGUAL / PORTAL LANGUAGE SWITCH:
 * Content pages live at per-language URLs (/en/..., /sv/...) and hold one
 * mount. The portal holds every language in ONE page and toggles them
 * client-side without navigating, so it holds one mount per language and calls
 * the global addSearch() after switching - the same contract the Fuse/Coveo/
 * Algolia engines implement. We hold one Pagefind instance per language
 * (createInstance()), so a switch is a lookup rather than an index teardown
 * and re-init. Which index an instance gets is decided when it is created, and
 * only by <html lang> - see getInstance().
 *
 * AJAX VARIANT:
 * With $is.ajax set, opening a topic replaces the contents of .site-content
 * instead of loading a page - taking our mount, the results panel and the
 * toolbar's search box with it. watchForContentSwap() picks that up and rebuilds
 * against the new markup; without it search would work exactly once per page
 * load.
 */
(function () {
    'use strict';

    var PAGE_SIZE = 10;
    var DEBOUNCE_MS = 200;

    // What Enter and the magnifier button ask for instead of DEBOUNCE_MS: the
    // reader has finished typing, so a wait would read as a dropped keypress.
    var NO_DEBOUNCE = 0;

    // LAB-536: words of page text a snippet may show. Pagefind defaults to 30,
    // about a line and a half at the result styling; 40 buys roughly one more
    // line while keeping a screenful of results.
    var EXCERPT_WORDS = 40;

    // Shown at an end of the snippet that does not reach the end of the page
    // text, so a cut sentence does not read as all the page says.
    var ELLIPSIS = '…';

    // LAB-538: what a filter group has to be worth before the panel shows it.
    // A group attached to a handful of pages in a publication of hundreds is
    // noise the reader has to read past - measured on the Paligo Documentation
    // build (633 pages), "Product" covered 5 pages, "HTML5 Categories" 3,
    // "Search Priority" 2. How MANY values a group holds is deliberately not
    // part of this: a single value covering a useful share of the publication
    // is the only way to filter by it, so hiding the group takes that away.
    var MIN_FACET_COVERAGE = 0.01;   // share of the indexed pages

    // How long the page count behind the coverage rule may hold up the search
    // UI. See indexedPageCount().
    var COUNT_TIMEOUT_MS = 2000;

    // Marks the portal container while results are showing, so
    // css/html5.pagefind.search.css can take the results panel out of its
    // absolute overlay positioning and let it push the footer down.
    var SEARCHING_CLASS = 'paligo-search-open';

    // Set on the element wrapping the mount, so the stylesheet can hide the
    // template's own "Search results" heading. We render our own in its place,
    // carrying the result count.
    var HOST_CLASS = 'paligo-search-host';

    // Set on a facet value that the current search has no hits for, and on a
    // group where that goes for every value. Both stay in the panel; the
    // stylesheet greys them out. See updateFacets().
    var EMPTY_VALUE_CLASS = 'paligo-search__facet-value--empty';
    var EMPTY_GROUP_CLASS = 'paligo-search__facet--empty';

    var SEPARATOR = ' › ';   // rightwards single angle quotation mark

    // Resolved once at parse time: this script is published to <root>/js/, so
    // the output root is one level up. Deriving the root from our own URL keeps
    // the engine reachable when the help center is served from a sub-path
    // rather than a domain root.
    var SCRIPT_SRC = (document.currentScript && document.currentScript.src) || '';

    function siteRoot() {
        try {
            return SCRIPT_SRC ? new URL('../', SCRIPT_SRC) : new URL('/', location.href);
        } catch (e) {
            return new URL('/', location.href);
        }
    }

    // The output root as an absolute path, always with a trailing slash: '/' at
    // a domain root, '/docs/' when the help center is served from a sub-path.
    function rootPath() {
        var path = siteRoot().pathname;
        return path.charAt(path.length - 1) === '/' ? path : path + '/';
    }

    /* -------------------------------------------------------------------
     * State
     * ------------------------------------------------------------------- */

    var instances = {};        // language -> Promise of a ready Pagefind instance
    var active = null;         // the mount currently wired up; see buildUi()

    // Every theme's search box: sidebar (theme 1), tool-search-form (theme 2),
    // navbar (theme 3), plus the Algolia-style .search-field class.
    var SEARCH_INPUTS = '.search-field, input[type="search"], .site-sidebar-search input,' +
        ' .tool-search-form input, .navbar-form input';

    /* -------------------------------------------------------------------
     * Localised strings
     *
     * Every word in the UI comes from strings the templates already resolve; a
     * Paligo-specific l10n key missing from a locale renders EMPTY rather than
     * falling back to English, so adding one costs work across the 39 locale
     * blocks in common/i8n.xml. That is why the result count is a number beside
     * the heading rather than a "12 results found" sentence, which would need a
     * phrase and plural handling per locale.
     *
     * The portal holds every language in ONE document, so a head <meta> can
     * only ever carry one of them. html5.pagefind.xsl therefore hangs the
     * strings on the mount, which knows its own language. The <meta> and
     * English fallbacks below cover output published before that change.
     * ------------------------------------------------------------------- */

    function metaText(name) {
        var tag = document.querySelector('meta[name="' + name + '"]');
        return tag && (tag.getAttribute('content') || '').trim();
    }

    function firstText() {
        for (var i = 0; i < arguments.length; i += 1) {
            var value = arguments[i];
            if (value) {
                value = String(value).trim();
                if (value) {
                    return value;
                }
            }
        }
        return '';
    }

    function strings(mount, host) {
        // The template renders a localised "Search results" heading right
        // above the mount - on the portal, one per language block. Reading it
        // keeps our heading in step with the other engines' wording for free.
        var heading = host && host.querySelector(':scope > h2');

        return {
            results: firstText(
                heading && heading.textContent,
                metaText('search.results'),
                'Search results'
            ),
            empty: firstText(
                mount.getAttribute('data-no-results'),
                metaText('no.search.results'),
                'No results found'
            ),
            more: firstText(
                mount.getAttribute('data-show-more'),
                metaText('show.more.label'),
                'Show more'
            )
        };
    }

    /* -------------------------------------------------------------------
     * The Pagefind engine
     * ------------------------------------------------------------------- */

    /*
     * LAB-538: how many pages this language's index holds, which is what the
     * coverage rule in facetWorthShowing() measures a filter group against.
     *
     * The Search API has no page count, and the alternative - search(null) and
     * count the results - costs around 220ms of the index load on a 633-page
     * build, paid on every page view. Pagefind's own manifest carries the
     * number, so we read it straight from the file. Note this is a request of
     * our own rather than a cache hit: Pagefind fetches the same file with a
     * ?ts= cache buster, so its copy is a different URL to ours.
     *
     * That makes it a network round trip on a cold visit, and search waits on
     * the result - so it is raced against COUNT_TIMEOUT_MS. A count we never
     * get is a coverage rule switched off, not a search box that never opens.
     *
     * It is Pagefind's file rather than ours, so treat every part of its shape
     * as optional: anything unexpected returns 0, which turns the coverage rule
     * off and leaves the single-value rule doing the work.
     */
    function indexedPageCount(lang) {
        var url;
        try {
            url = new URL('pagefind/pagefind-entry.json', siteRoot()).href;
        } catch (e) {
            return Promise.resolve(0);
        }
        var timeout = new Promise(function (resolve) {
            setTimeout(function () { resolve(0); }, COUNT_TIMEOUT_MS);
        });
        var read = fetch(url)
            .then(function (response) {
                return response.ok ? response.json() : null;
            })
            .then(function (entry) {
                var languages = (entry && entry.languages) || {};
                /*
                 * Pagefind keys the manifest by the whole tag it detected,
                 * lower-cased ("en-us"), so take an exact match first. The base
                 * tag is only a fallback, and it has to stay one: a build
                 * holding both "en-us" and "en-gb" would otherwise count
                 * whichever came first, while Pagefind searches the exact one.
                 */
                var wanted = String(lang || '').toLowerCase();
                var exact = languages[wanted];
                if (exact) {
                    return exact.page_count || 0;
                }
                var base = baseLanguage(lang);
                var found = 0;
                Object.keys(languages).forEach(function (key) {
                    if (!found && baseLanguage(key) === base) {
                        found = languages[key].page_count || 0;
                    }
                });
                return found;
            })
            .catch(function () {
                return 0;
            });
        return Promise.race([read, timeout]);
    }

    function baseLanguage(lang) {
        return String(lang || '').toLowerCase().split('-')[0];
    }

    function getInstance(lang) {
        if (instances[lang]) {
            return instances[lang];
        }
        var root = siteRoot();
        instances[lang] = import(new URL('pagefind/pagefind.js', root).href)
            .then(function (mod) {
                // createInstance() arrived in Pagefind 1.4. Checked explicitly so
                // a base image rolled back to an older Pagefind says so in the
                // console instead of losing search without a word.
                if (typeof mod.createInstance !== 'function') {
                    var unsupported = new Error(
                        'Pagefind runtime is too old: createInstance() is missing (needs 1.4 or later)'
                    );
                    unsupported.paligoUnsupportedRuntime = true;
                    throw unsupported;
                }
                /*
                 * Pagefind 1.5.2 picks which language index to load from
                 * <html lang> only: a language passed to createInstance() or
                 * options() is silently overwritten by its own
                 * detectLanguage(), and the init() it returns drops the
                 * overrideLanguage argument. So we set the attribute, create in
                 * the SAME tick (createInstance reads it synchronously), and
                 * put it back. The instance keeps the language it was born
                 * with, which is what lets us hold one per language at once.
                 * The portal shares one document across languages, so restoring
                 * the attribute leaves relabelling to the portal script.
                 */
                var previous = document.documentElement.lang;
                document.documentElement.lang = lang;
                try {
                    return mod.createInstance();
                } finally {
                    document.documentElement.lang = previous;
                }
            })
            .then(function (pf) {
                pf.options({
                    // Prepended to every result URL. Pagefind stores paths
                    // relative to the indexed root, so this is what makes the
                    // links correct under a sub-path deployment.
                    baseUrl: root.pathname,
                    excerptLength: EXCERPT_WORDS
                });
                return Promise.resolve(pf.init()).then(function () {
                    // Required: Pagefind loads its filter chunks lazily and a
                    // search only reports counts for the chunks already in
                    // memory, so without this first call every search comes
                    // back with an empty `filters` object (Pagefind 1.5.2).
                    return Promise.all([pf.filters(), indexedPageCount(lang)])
                        .then(function (both) {
                            return { pf: pf, allFilters: both[0], pages: both[1] };
                        });
                });
            })
            .catch(function (e) {
                // Let the next attempt retry from scratch rather than caching
                // a rejected promise, which would kill search for the rest of
                // the page session.
                delete instances[lang];
                if (window.console) {
                    // A missing or wrong-version runtime is a build problem
                    // worth seeing; a missing index for one language (an output
                    // published without search) is routine, so that stays quiet.
                    if (e && e.paligoUnsupportedRuntime) {
                        console.warn('Pagefind search disabled: ' + e.message);
                    } else {
                        console.debug('Pagefind failed to load', e);
                    }
                }
                return null;
            });
        return instances[lang];
    }

    // The language whose index Pagefind should load. On the portal (many
    // languages in one page) that is the selected portalLanguage; everywhere
    // else it is the page's own <html lang>.
    // NB: `portalLanguage` is a global set by the portal templates (see
    // html5-2.xsl and siblings) and read by every search engine here; if that
    // global is ever renamed, this falls back to <html lang> with no error.
    function currentLang() {
        if (document.querySelector('[data-portal-language]') &&
            typeof portalLanguage !== 'undefined' && portalLanguage) {
            return portalLanguage;
        }
        return document.documentElement.lang || '';
    }

    /* -------------------------------------------------------------------
     * Breadcrumbs
     *
     * Two ways to name a result's ancestors, best first.
     *
     * 1. The site TOC. Content pages carry the whole publication as a nested
     *    <ul>, so walking up from the result's own entry gives the exact
     *    titles an author wrote - capitalisation and all ("HTML and HTML5
     *    Styling", not "Html and html5 styling"). This is the path taken on
     *    every topic page.
     *
     * 2. The URL slug. The portal holds only top-level entries, so deeper
     *    results there have no TOC to walk. Slugs are derived from titles, so
     *    prettifying one loses the author's capitalisation - hence the
     *    fallback.
     * ------------------------------------------------------------------- */

    var tocLinks = null;   // lazy pathname -> TOC anchor index

    function indexTocLinks() {
        var map = {};
        // Scoped to the sidebar TOC: the top nav links some of the same pages
        // and comes first in the document, so its flat <li>s would shadow the
        // TOC's nesting. The portal has no sidebar and holds only top-level
        // entries, so there the whole document is indexed.
        var scope = document.querySelector('.nav-site-sidebar') || document;
        var links = scope.querySelectorAll('a[href$=".html"]');
        Array.prototype.forEach.call(links, function (a) {
            // Resolve via .pathname so the portal's "en/x.html" and a topic
            // page's "../x.html" collapse to the same absolute key.
            if (!map[a.pathname]) {
                map[a.pathname] = a;
            }
        });
        return map;
    }

    // Ancestor titles for a result, read off the TOC nesting. Returns null when
    // the result is not in a nested list on this page, so the caller can fall
    // back to the slug.
    function trailFromToc(pathname) {
        if (tocLinks === null) {
            tocLinks = indexTocLinks();
        }
        var anchor = tocLinks[pathname];
        if (!anchor) {
            return null;
        }
        var item = anchor.closest('li');
        if (!item) {
            return null;
        }
        var titles = [];
        while (item) {
            var parent = item.parentElement && item.parentElement.closest('li');
            if (!parent) {
                break;
            }
            // A section head is the <li>'s own first anchor. It often has no
            // href, only expanding the branch, so its title is read from the
            // DOM rather than by looking up a "<directory>.html" page.
            var head = parent.querySelector(':scope > a');
            var title = head && (head.textContent || '').trim();
            if (title) {
                titles.unshift(title);
            }
            item = parent;
        }
        return titles.length ? titles : null;
    }

    // "publish-content" -> "Publish content".
    function titleiseSlug(slug) {
        var text = slug;
        try {
            text = decodeURIComponent(slug);
        } catch (e) {
            // A lone '%' in the slug makes this throw, which would travel up
            // through renderResult() and take a whole page of results down with
            // it. The raw segment reads well enough.
        }
        var words = text.replace(/-+/g, ' ').trim();
        return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
    }

    // Fallback for pages without the full TOC - in practice the portal, which
    // holds every language in one document and so lists only the top level.
    // Most ancestors are also topics in their own right (/en/publish/ has
    // /en/publish.html beside it), so where the page happens to link one we
    // still get the author's own title; only the rest are prettified slugs.
    function trailFromUrl(pathname) {
        // Relative to the output root, so a help center served from /docs/ does
        // not mistake "docs" for the language directory below.
        var root = rootPath();
        var relative = pathname.indexOf(root) === 0
            ? pathname.slice(root.length)
            : pathname.replace(/^\//, '');
        var segments = relative.split('/').filter(Boolean);
        // Drop the file itself; what remains are its ancestor directories.
        segments.pop();
        // Drop the language directory (en/..., sv/...) - every content page
        // lives under one, so it says nothing.
        var language = segments.shift();
        if (tocLinks === null) {
            tocLinks = indexTocLinks();
        }
        // rootPath() ends in a slash, so this is the language directory's own
        // absolute path - the same shape as the pathname keys in tocLinks.
        var walked = root + language;
        return segments.map(function (segment) {
            walked += '/' + segment;
            var sibling = tocLinks[walked + '.html'];
            var title = sibling && (sibling.textContent || '').trim();
            return title || titleiseSlug(segment);
        }).filter(Boolean);
    }

    // Build "Publish > Layouts" for a result URL. Returns '' for a top-level
    // topic, which has no ancestors worth showing.
    function breadcrumbFor(href) {
        var url;
        try {
            url = new URL(href, document.baseURI);
        } catch (e) {
            return '';
        }
        var titles = trailFromToc(url.pathname) || trailFromUrl(url.pathname);
        return titles.join(SEPARATOR);
    }

    /* -------------------------------------------------------------------
     * Rendering helpers
     * ------------------------------------------------------------------- */

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) {
            node.className = className;
        }
        if (text !== undefined && text !== null) {
            node.textContent = text;
        }
        return node;
    }

    /*
     * LAB-536: which ends of the snippet are cut. Pagefind does not report this,
     * but the excerpt is a verbatim slice of the page text the fragment gives us
     * as `content`, so where the slice sits inside it answers the question.
     *
     * `excerpt` must be the decoded text, without the <mark> wrappers. Both sides
     * are squeezed to single spaces because Pagefind rejoins excerpt words with
     * one space each while `content` keeps the page's own whitespace.
     *
     * Text that is missing or occurs more than once reports neither end: a topic
     * abstract is routinely repeated as its opening paragraph, and marking the
     * wrong copy would claim a mid-page snippet starts the page.
     */
    function excerptEdges(excerpt, content) {
        var text = String(excerpt || '').replace(/\s+/g, ' ').trim();
        var whole = String(content || '').replace(/\s+/g, ' ').trim();
        var at = text ? whole.indexOf(text) : -1;
        if (at < 0 || at !== whole.lastIndexOf(text)) {
            return { cutStart: false, cutEnd: false };
        }
        return { cutStart: at > 0, cutEnd: at + text.length < whole.length };
    }

    // Pagefind's excerpt is the one piece of result data that carries markup:
    // the matched words come wrapped in <mark>. Parsed into an inert <template>
    // - whose content never loads resources or runs scripts - then copied across
    // as text and <mark> only, unwrapping anything else. Entities stay correctly
    // decoded, and no unintended markup can reach the page.
    function setExcerpt(target, html, content) {
        var template = document.createElement('template');
        template.innerHTML = html || '';
        target.textContent = '';

        // Decoded and stripped of <mark> by the template, which is the shape
        // `content` is in.
        var edges = excerptEdges(template.content.textContent, content);

        (function copy(from, to) {
            Array.prototype.forEach.call(from.childNodes, function (node) {
                if (node.nodeType === 3) {
                    to.appendChild(document.createTextNode(node.nodeValue));
                } else if (node.nodeType === 1) {
                    if (node.tagName === 'MARK') {
                        var mark = document.createElement('mark');
                        copy(node, mark);
                        to.appendChild(mark);
                    } else {
                        copy(node, to);
                    }
                }
            });
        }(template.content, target));

        // Added around the copy so they stay outside any <mark> and are never
        // mistaken for matched text.
        if (edges.cutStart) {
            target.insertBefore(document.createTextNode(ELLIPSIS), target.firstChild);
        }
        if (edges.cutEnd) {
            target.appendChild(document.createTextNode(ELLIPSIS));
        }
    }

    /* -------------------------------------------------------------------
     * The UI
     * ------------------------------------------------------------------- */

    // Build the shell once per mount and remember the nodes we update. `active`
    // holds everything the search flow needs, so switching language is a matter
    // of building a new one against that language's mount.
    function buildUi(mount, lang, ready) {
        mount.textContent = '';

        var host = mount.closest('.search-container');
        var text = strings(mount, host);

        var count = el('span', 'paligo-search__count');
        var heading = el('h2', 'paligo-search__heading', text.results + ' ');
        heading.appendChild(count);

        var status = el('div', 'paligo-search__status');
        status.setAttribute('aria-live', 'polite');
        status.appendChild(heading);

        // Hidden until a search has actually run, matching what clearResults()
        // leaves behind. onSearchInput() opens the panel before the debounced
        // search resolves, so a visible-from-the-start facet card would show
        // every group with an empty count for that window - and with
        // use.pagefind.facets off it would be an empty box that never fills.
        var facets = el('aside', 'paligo-search__facets');
        facets.hidden = true;

        var results = el('ol', 'paligo-search__results');
        var empty = el('p', 'paligo-search__empty', text.empty);
        empty.hidden = true;

        var more = el('button', 'paligo-search__more');
        more.type = 'button';
        more.hidden = true;

        var main = el('div', 'paligo-search__main');
        main.appendChild(results);
        main.appendChild(empty);
        main.appendChild(more);

        var body = el('div', 'paligo-search__body');
        body.appendChild(facets);
        body.appendChild(main);

        mount.appendChild(status);
        mount.appendChild(body);

        // Ours replaces the template's heading, because it carries the count,
        // so mark the wrapper and let the stylesheet hide the original.
        if (host) {
            host.classList.add(HOST_CLASS);
        }

        active = {
            mount: mount,
            lang: lang,
            pf: ready.pf,
            // Kept so resync() can rebuild this UI against a replaced mount
            // without going back to the engine for the filter set.
            allFilters: ready.allFilters,
            // Same reason: the page count behind the LAB-538 coverage rule is
            // a property of the index, so a rebuild reuses it.
            pages: ready.pages,
            text: text,
            nodes: {
                count: count, facets: facets, results: results,
                empty: empty, more: more
            },
            // group -> value -> {row, input, hits}
            facetNodes: {},
            selected: {},    // group -> array of checked values
            hits: [],        // the current result handles, unrendered
            rendered: '',    // the query the panel is currently showing
            shown: 0,
            // LAB-596: which rendered result the arrow keys are on, as an index
            // into the rendered <li>s. -1 is "none yet", which is also how
            // renderMore() knows it is the first page and should highlight it.
            activeIndex: -1,
            // The highlighted <li> itself, so moving the highlight touches two
            // rows rather than every rendered one.
            activeItem: null,
            // Set when ArrowDown ran off the end of a page and asked for the
            // next one, so the fetch that lands knows to carry on moving.
            pendingAdvance: false,
            fetching: false, // a renderMore() page is in flight
            // Bumped every time a search is issued or abandoned. Anything
            // async started under an older value is discarded when it lands:
            // the debouncedSearch() itself, and the data() fetches renderMore()
            // awaits. Clearing the box bumps it too, since that abandons a
            // search without issuing a newer one for Pagefind to supersede.
            token: 0,
            // Containers toggled while searching, derived from the mount so we
            // always target the active language's block.
            searchContainer: host,
            portalWrapper: mount.closest('.portal-search-result'),
            portalBody: mount.closest('.portal-body-container'),
            topicContent: document.getElementById('topic-content')
        };

        more.addEventListener('click', function () {
            renderMore();
        });

        // A result pointing at the page that is already open. html5-2-ajax.js
        // cancels that click (`this.href === window.location.href` - it has
        // nothing to swap), so .site-content never changes, the observer never
        // fires and resync() never runs, leaving the reader staring at the
        // results with the topic hidden underneath. Close the panel ourselves:
        // same end state as opening any other result.
        var session = active;
        results.addEventListener('click', function (event) {
            // Ignored once this list belongs to a replaced session (a language
            // switch, an AJAX rebuild): hidePanel() only targets the current
            // one, so acting here would hide a panel the reader is using.
            if (session !== active) {
                return;
            }
            var link = event.target.closest && event.target.closest('a[href]');
            if (link && results.contains(link) && link.href === window.location.href) {
                hidePanel();
            }
        });

        buildFacets(ready.allFilters, ready.pages);
        return active;
    }

    /*
     * LAB-538: whether a filter group earns a row in the panel.
     *
     * Decided once, off the whole index, not per search: a group that is worth
     * showing has to stay in place while the reader types, or the panel
     * reshuffles under the pointer. Values that match nothing in the current
     * search are greyed out by updateFacets() instead.
     *
     * Coverage is the sum of the group's value counts, which double-counts a
     * page carrying two values of the same group. That only ever reads high,
     * so a group failing this test is genuinely below the threshold - the
     * approximation can leave a thin group in, never drop a broad one.
     */
    function facetWorthShowing(values, pages) {
        var names = Object.keys(values || {});
        if (!names.length) {
            return false;
        }
        // No page count means no denominator - keep the group rather than
        // guess. See indexedPageCount().
        if (!pages) {
            return true;
        }
        var tagged = 0;
        names.forEach(function (name) {
            tagged += values[name];
        });
        return tagged >= pages * MIN_FACET_COVERAGE;
    }

    // The set of groups and values Pagefind reports is the same for every
    // search - only the counts move, and values that match nothing come back as
    // zero. So the panel is built once and afterwards only updated, which keeps
    // an open group open and a focused checkbox focused while the reader types.
    function buildFacets(allFilters, pages) {
        var groups = Object.keys(allFilters || {}).filter(function (group) {
            return facetWorthShowing(allFilters[group], pages);
        }).sort();
        groups.forEach(function (group) {
            var details = el('details', 'paligo-search__facet');
            var summary = el('summary', 'paligo-search__facet-name', group + ' ');
            var groupCount = el('span', 'paligo-search__facet-count');
            summary.appendChild(groupCount);
            details.appendChild(summary);

            var list = el('ul', 'paligo-search__facet-values');
            var values = {};

            // Alphabetical and fixed. Ordering by hit count would reshuffle the
            // list on every keystroke, moving a value out from under the
            // pointer as the reader goes to click it.
            Object.keys(allFilters[group]).sort().forEach(function (value) {
                var row = el('li', 'paligo-search__facet-value');
                var label = el('label', 'paligo-search__facet-label');

                var input = el('input', 'paligo-search__facet-input');
                input.type = 'checkbox';
                input.value = value;
                input.addEventListener('change', function () {
                    onFacetChange(group);
                });

                var hits = el('span', 'paligo-search__facet-hits');

                label.appendChild(input);
                label.appendChild(el('span', 'paligo-search__facet-text', value));
                label.appendChild(hits);
                row.appendChild(label);
                list.appendChild(row);

                values[value] = { row: row, input: input, hits: hits };
            });

            details.appendChild(list);
            active.nodes.facets.appendChild(details);
            active.facetNodes[group] = { details: details, count: groupCount, values: values };
        });
    }

    function onFacetChange(group) {
        var nodes = active.facetNodes[group];
        var chosen = Object.keys(nodes.values).filter(function (value) {
            return nodes.values[value].input.checked;
        });
        if (chosen.length) {
            active.selected[group] = chosen;
        } else {
            delete active.selected[group];
        }
        // The query is unchanged but its answer is not, so what is on screen no
        // longer counts as showing it - see alreadyShowing().
        resetHighlight();
        // Debounced like typing is: the reader ticking three boxes in a row
        // should cost one search, not three.
        runSearch(currentQuery(), DEBOUNCE_MS);
    }

    /*
     * Which count to show against each value.
     *
     * Pagefind returns two sets. `filters` counts what is left once the
     * reader's current selection is applied; `totalFilters` ignores the
     * selection and counts the search term alone.
     *
     * Values inside one group are OR'd together, so for a group the reader has
     * already picked from, `filters` answers the wrong question - having chosen
     * Plan:Business, "Enterprise 5" would mean "5 results are Business AND
     * Enterprise", when clicking it in fact widens the search to 18. Groups the
     * reader has not touched are AND'd against the selection, so there
     * `filters` is exactly right.
     *
     * So: `totalFilters` for a group with a selection, `filters` for the rest.
     * Known inaccuracy: with selections in two groups, each selected group's
     * numbers ignore the other group's selection too, so they read slightly
     * high. Fixing that needs an extra search per selected group.
     */
    function countsFor(group, result) {
        var source = active.selected[group] ? result.totalFilters : result.filters;
        return (source && source[group]) || {};
    }

    /*
     * Every value keeps its row for the life of the panel; one that matches
     * nothing in the current search is greyed out and disabled rather than
     * taken away. Removing rows moved the remaining ones under the pointer and
     * made a value the reader had just seen look like a bug, and a zero is an
     * answer in itself - the term genuinely has nothing under that value.
     */
    function updateFacets(result) {
        Object.keys(active.facetNodes).forEach(function (group) {
            var nodes = active.facetNodes[group];
            var counts = countsFor(group, result);
            var available = 0;

            Object.keys(nodes.values).forEach(function (value) {
                var entry = nodes.values[value];
                var hits = counts[value] || 0;
                // A checked value stays live at zero, so it can be unchecked.
                var usable = hits > 0 || entry.input.checked;
                entry.input.disabled = !usable;
                entry.row.classList.toggle(EMPTY_VALUE_CLASS, !usable);
                entry.hits.textContent = hits;
                if (hits > 0) {
                    available += 1;
                }
            });

            // The count beside a collapsed group name: how many values are
            // worth opening it for.
            nodes.count.textContent = available;
            nodes.details.classList.toggle(EMPTY_GROUP_CLASS, available === 0);
        });

        active.nodes.facets.hidden = !facetsWorthShowing(result);
    }

    /*
     * Nothing to filter, so the panel would be a card of dead rows beside the
     * results: no groups at all (use.pagefind.facets off, or every group below
     * the coverage threshold), or a search that came back empty.
     *
     * A search narrowed to nothing by the reader's own selection is the
     * exception - hiding the panel there would take away the checkbox they need
     * to click to get back.
     */
    function facetsWorthShowing(result) {
        if (!Object.keys(active.facetNodes).length) {
            return false;
        }
        return result.results.length > 0 ||
            Object.keys(active.selected).length > 0;
    }

    function renderResult(data) {
        var item = el('li', 'paligo-search__result');

        var trail = breadcrumbFor(data.url);
        if (trail) {
            item.appendChild(el('p', 'paligo-search__result-path', trail));
        }

        var link = el('a', 'paligo-search__result-link', data.meta && data.meta.title
            ? data.meta.title
            : data.url);
        link.href = data.url;
        var title = el('h3', 'paligo-search__result-title');
        title.appendChild(link);
        item.appendChild(title);

        var excerpt = el('p', 'paligo-search__result-excerpt');
        setExcerpt(excerpt, data.excerpt, data.content);
        item.appendChild(excerpt);

        // Headings within the page that matched separately. Pagefind only
        // produces these where an indexed page holds several anchored sections;
        // Paligo publishes one topic per page, so the only sub-result there is
        // the page itself, which the filter drops.
        var subs = (data.sub_results || []).filter(function (sub) {
            return sub.url && sub.url !== data.url;
        });
        if (subs.length) {
            var list = el('ul', 'paligo-search__result-subs');
            subs.forEach(function (sub) {
                var subItem = el('li', 'paligo-search__result-sub');
                var subLink = el('a', 'paligo-search__result-sub-link', sub.title);
                subLink.href = sub.url;
                subItem.appendChild(subLink);
                list.appendChild(subItem);
            });
            item.appendChild(list);
        }

        return item;
    }

    /* -------------------------------------------------------------------
     * LAB-596: keyboard navigation of the result list
     *
     * Stopping Enter from reloading the page left it with nothing to do. These
     * give it a target: the first result is highlighted as soon as a page of
     * them renders, the arrows move that highlight, and Enter follows it -
     * unless the layout's "Search on Enter key" setting says otherwise, see
     * enterKeyBehaviour().
     *
     * The search box keeps focus throughout and the highlight is drawn by us,
     * so the reader can still edit their query while moving through results.
     * ------------------------------------------------------------------- */

    var ACTIVE_RESULT = 'paligo-search__result--active';

    /*
     * The layout's "Search on Enter key" setting (enter.key.search.behaviour),
     * emitted as window.enterKey by html5-2.xsl and already honoured by the
     * fuzzy and Coveo engines. Read here so one keystroke does not mean two
     * different things depending on which engine the customer picked.
     *
     *   'select' (default) results appear while typing; Enter opens the
     *                      highlighted result and the arrows move the highlight
     *   'search'           nothing is searched until Enter or the magnifier;
     *                      no highlight, and Enter never opens a result
     *   'none'             results appear while typing, but Enter and the
     *                      arrows are left alone
     *
     * Enter is still kept away from the form in every mode - an unhandled
     * submit reloads the page, which is the bug all of this started from.
     */
    function enterKeyBehaviour() {
        var value = typeof window.enterKey !== 'undefined' ? window.enterKey : '';
        return (value === 'search' || value === 'none') ? value : 'select';
    }

    // Only 'select' gives the result list a highlight, so only 'select' has
    // anything for the arrows to move or for Enter to follow.
    function highlightEnabled() {
        return enterKeyBehaviour() === 'select';
    }

    function resultItems() {
        if (!active) {
            return [];
        }
        return active.nodes.results.children;
    }

    // The link a highlighted result leads to. Only the result's own title link:
    // the matched sub-headings under it are extra destinations for the mouse,
    // not separate stops for the arrows.
    function activeResultLink() {
        var item = active ? active.activeItem : null;
        return item ? item.querySelector('.paligo-search__result-link') : null;
    }

    // Move the highlight to `index`, or clear it with -1. An out-of-range index
    // is ignored, so ArrowUp on the first result stays put. `scroll` is only
    // set for a move the reader asked for with an arrow key.
    function highlightResult(index, scroll) {
        if (!active) {
            return;
        }
        var items = resultItems();
        if (index >= items.length || index < -1) {
            return;
        }
        if (active.activeItem) {
            active.activeItem.classList.remove(ACTIVE_RESULT);
            active.activeItem.removeAttribute('aria-current');
        }
        active.activeIndex = index;
        active.activeItem = index < 0 ? null : items[index];
        if (!active.activeItem) {
            return;
        }
        var item = active.activeItem;
        item.classList.add(ACTIVE_RESULT);
        // aria-current: the themes' search boxes are plain inputs, not
        // comboboxes, so the markup carries no listbox semantics to announce.
        item.setAttribute('aria-current', 'true');
        if (scroll && item.scrollIntoView) {
            item.scrollIntoView({ block: 'nearest' });
        }
    }

    // Everything that stops being true when the result list does: the query the
    // panel is showing, and the highlight standing on one of its rows. Cleared
    // together, in one place, because a path that clears only some of it leaves
    // alreadyShowing() naming results that are gone and Enter doing nothing.
    function resetHighlight() {
        if (!active) {
            return;
        }
        highlightResult(-1);
        active.rendered = '';
        active.pendingAdvance = false;
    }

    // ArrowDown/ArrowUp. Past the last rendered result it asks for the next
    // page and leaves a note for the fetch to finish the move, so holding
    // ArrowDown walks the whole result set rather than stopping at ten.
    // `repeat` marks a keypress the reader is holding down rather than pressing.
    // Reports whether the highlight actually moved.
    function moveHighlight(step, repeat) {
        if (!active) {
            return false;
        }
        if (step < 0) {
            // Moving back cancels a page still on its way to finish an earlier
            // ArrowDown, so the highlight follows the last key pressed.
            active.pendingAdvance = false;
        } else if (active.fetching && active.pendingAdvance) {
            // A page is already on its way to finish an earlier ArrowDown; a
            // second one has nowhere to go until it lands.
            return false;
        }
        var next = active.activeIndex + step;
        if (next < 0) {
            return false;
        }
        if (next >= resultItems().length) {
            // Auto-repeat stops at the end of the rendered page. Held down it
            // would otherwise chain-load page after page, each one a round of
            // fetches and ten more rows that are never removed.
            if (!repeat && active.shown < active.hits.length) {
                active.pendingAdvance = true;
                renderMore();
                return true;
            }
            return false;
        }
        // The highlight moves on its own now, so a page still in flight for an
        // earlier ArrowDown no longer has a move to finish.
        active.pendingAdvance = false;
        highlightResult(next, true);
        return true;
    }

    // Hand the "a page is in flight" flag back, but only if it is still the one
    // this fetch set: a superseded fetch landing late must not clear the flag
    // belonging to the fetch that replaced it, or the guard in renderMore()
    // would let a second click append the same page twice. Compared against the
    // session's own token, so a fetch for a language the reader has since left
    // still releases its own flag.
    function releaseFetching(session, token) {
        if (session.token === token) {
            session.fetching = false;
        }
    }

    // Append the next page of results. Each Pagefind hit is a handle whose
    // data() call fetches the page's index fragment, so only what is actually
    // on screen is ever loaded.
    function renderMore() {
        // One page at a time: a second call while the fetches are in flight
        // would slice the same range again and append every hit twice.
        if (active.fetching) {
            return;
        }
        // The session as well as the token: buildUi() starts each language's
        // state at token 0, so on the portal the number alone cannot tell one
        // language's abandoned fetch from another language's first search.
        var session = active;
        var token = active.token;
        var slice = active.hits.slice(active.shown, active.shown + PAGE_SIZE);
        if (!slice.length) {
            return;
        }

        session.fetching = true;
        // Each fetch settles on its own, so one fragment failing to load costs
        // its result rather than the whole page of them.
        Promise.all(slice.map(function (hit) {
            return hit.data().then(null, function (e) {
                if (window.console) {
                    console.debug('Pagefind result fetch failed', e);
                }
                return null;
            });
        })).then(function (pages) {
            releaseFetching(session, token);
            if (session !== active || token !== active.token) {
                return;   // a newer search replaced these results mid-fetch
            }
            pages.forEach(function (data) {
                if (data) {
                    active.nodes.results.appendChild(renderResult(data));
                }
            });
            // Advanced by the slice rather than by what rendered, so "Show
            // more" moves on instead of re-requesting a failed fragment.
            active.shown += slice.length;
            updateMoreButton();
            // What the panel now holds, for alreadyShowing(). Only rows that
            // reached the screen count: if every fragment fetch failed the list
            // is empty, and Enter has to be able to run the search again.
            if (active.nodes.results.children.length) {
                active.rendered = active.query;
            }
            var advance = active.pendingAdvance;
            active.pendingAdvance = false;
            // The first page highlights its first result, without scrolling -
            // the reader may still be typing. A page fetched because ArrowDown
            // ran off the end carries that move on, and does scroll.
            if (!highlightEnabled()) {
                highlightResult(-1);
            } else if (active.activeIndex < 0) {
                highlightResult(0, false);
            } else if (advance) {
                highlightResult(active.activeIndex + 1, true);
            }
        }).catch(function (e) {
            releaseFetching(session, token);
            if (session === active && token === active.token) {
                active.pendingAdvance = false;
            }
            if (window.console) {
                console.debug('Pagefind result rendering failed', e);
            }
            // Leave the button showing, so the reader can still ask for the rest
            // after a half-rendered page.
            if (session === active && token === active.token) {
                updateMoreButton();
            }
        });
    }

    function updateMoreButton() {
        var remaining = active.hits.length - active.shown;
        var button = active.nodes.more;
        button.hidden = remaining <= 0;
        if (remaining > 0) {
            button.textContent = active.text.more + ' (' +
                Math.min(remaining, PAGE_SIZE) + ')';
        }
    }

    function showResult(result) {
        active.hits = result.results;
        active.shown = 0;
        // A new set of results: the old highlight named a row that is about to
        // be thrown away, and -1 is what tells renderMore() to highlight the
        // first row of the replacement.
        resetHighlight();
        // A page fetch from the superseded search may still be in flight; its
        // flag would block the renderMore() below and leave a result count above
        // an empty list until the reader typed again.
        active.fetching = false;
        active.nodes.results.textContent = '';

        var total = result.results.length;
        active.nodes.count.textContent = total;
        active.nodes.empty.hidden = total > 0;

        updateFacets(result);
        // Hidden until the first page has landed; renderMore() reveals it.
        active.nodes.more.hidden = true;
        renderMore();
    }

    /* -------------------------------------------------------------------
     * Search flow
     * ------------------------------------------------------------------- */

    function currentQuery() {
        return active && active.query ? active.query : '';
    }

    // NO_DEBOUNCE still goes through debouncedSearch, which resolves an
    // already-queued search to null and so cancels it.
    function runSearch(query, debounceMs) {
        if (!active) {
            return;
        }
        active.query = query;

        var pf = active.pf;
        var filters = active.selected;
        // debouncedSearch resolves to null when a NEWER call supersedes this
        // one, so Pagefind handles the keystroke race itself. The token covers
        // the case it cannot: clearing the box issues no newer call, so without
        // it this search would resolve and render into the panel just hidden.
        var token = (active.token += 1);
        pf.debouncedSearch(query, { filters: filters }, debounceMs)
            .then(function (result) {
                if (result === null || !active || active.pf !== pf ||
                    active.token !== token) {
                    return;
                }
                showResult(result);
            })
            .catch(function (e) {
                // showResult() is what normally hands the page-fetch flag back
                // after a search supersedes an in-flight renderMore(), and a
                // failed search never reaches it. Without this the flag stays
                // set for good and both "Show more" and ArrowDown paging are
                // dead until the reader reloads.
                if (active && active.pf === pf && active.token === token) {
                    active.fetching = false;
                    active.pendingAdvance = false;
                }
                if (window.console) {
                    console.debug('Pagefind search failed', e);
                }
            });
    }

    function showPanel() {
        if (!active) {
            return;
        }
        if (active.searchContainer) {
            active.searchContainer.style.display = 'block';
        }
        // The portal nests .search-container inside .portal-search-result,
        // which is hidden by default - reveal it too or results render into a
        // hidden box.
        if (active.portalWrapper) {
            active.portalWrapper.style.display = 'block';
        }
        if (active.portalBody) {
            active.portalBody.classList.add(SEARCHING_CLASS);
        }
        if (active.topicContent) {
            active.topicContent.style.display = 'none';
        }
    }

    function hidePanel() {
        if (!active) {
            return;
        }
        if (active.searchContainer) {
            active.searchContainer.style.display = 'none';
        }
        if (active.portalWrapper) {
            active.portalWrapper.style.display = 'none';
        }
        if (active.portalBody) {
            active.portalBody.classList.remove(SEARCHING_CLASS);
        }
        if (active.topicContent) {
            active.topicContent.style.display = '';
        }
        // Nothing on screen answers the query any more, so Enter has to reopen
        // the panel before it can open a result - see alreadyShowing().
        resetHighlight();
    }

    // Empty the panel, back to the state buildUi() leaves behind. Hiding it is
    // not enough: the next keystroke reveals the panel before the new search has
    // resolved, showing the previous search's hits for the debounce plus the
    // first fragment fetch.
    function clearResults() {
        if (!active) {
            return;
        }
        active.hits = [];
        active.shown = 0;
        active.fetching = false;
        active.nodes.results.textContent = '';
        active.nodes.count.textContent = '';
        active.nodes.empty.hidden = true;
        active.nodes.more.hidden = true;
        active.nodes.facets.hidden = true;
        resetHighlight();
    }

    // Clearing the box ends the search, so the filters chosen for it go too -
    // otherwise they silently narrow the next, unrelated search.
    function resetFilters() {
        if (!active) {
            return;
        }
        active.selected = {};
        Object.keys(active.facetNodes).forEach(function (group) {
            var nodes = active.facetNodes[group];
            Object.keys(nodes.values).forEach(function (value) {
                nodes.values[value].input.checked = false;
            });
        });
    }

    // What the reader can actually see in a search box. The portal renders one
    // box per language and hides all but the current one, so the hidden box's
    // leftover text must not count.
    function visibleQuery() {
        var inputs = document.querySelectorAll(SEARCH_INPUTS);
        for (var i = 0; i < inputs.length; i += 1) {
            if (inputs[i].getClientRects().length) {
                var value = (inputs[i].value || '').trim();
                if (value) {
                    return value;
                }
            }
        }
        return '';
    }

    // Everything a query does to the panel, shared by typing and by submitting.
    function applyQuery(query, debounceMs) {
        if (query === '') {
            resetFilters();
            if (active) {
                active.query = '';
                // Abandons both the search still being debounced and any
                // result fetch already in flight - see runSearch().
                active.token += 1;
                clearResults();
            }
            hidePanel();
            return;
        }
        showPanel();
        runSearch(query, debounceMs);
    }

    function onSearchInput() {
        var query = (this.value || '').trim();
        // "Start search on Enter": typing must not open the panel. Emptying the
        // box still closes it, since there is then nothing left to show.
        if (query !== '' && enterKeyBehaviour() === 'search') {
            return;
        }
        applyQuery(query, DEBOUNCE_MS);
    }

    /* -------------------------------------------------------------------
     * LAB-596: submitting a search box
     *
     * Every theme wraps its box in a <form> carrying no action, and nothing in
     * the themes handles that form's submit - search runs off the 'input' event
     * above, so an unhandled submit reloads the page.
     *
     * Both handlers below exist because they answer different events. Enter is
     * stopped on the input, before the form ever sees it, which also covers a
     * box a theme leaves outside a form. The magnifier button beside the box
     * (the portal's, and theme 3's header) submits with no keystroke at all, so
     * the form needs one of its own.
     * ------------------------------------------------------------------- */

    /*
     * Whether this box's Enter is ours to take.
     *
     * SEARCH_INPUTS is deliberately broad - it has to match four themes' boxes -
     * and the layout editor lets customers add their own markup to these pages.
     * A form that posts somewhere is theirs, so Enter and the submit button have
     * to keep reaching it. Paligo's own search forms carry no action.
     */
    function ownsSubmit(form) {
        // An empty action="" counts as posting nowhere: the browser resolves it
        // to the current URL - the very reload this fixes.
        return !form || !form.getAttribute('action');
    }

    // The box in a submitted form whose text the reader can actually see. Same
    // rule as visibleQuery(), scoped to the one form: the portal renders a box
    // per language and hides all but the current one. The focused box wins,
    // since that is the one Enter came from.
    function submittedQuery(form) {
        var focused = document.activeElement;
        if (focused && form.contains(focused) && focused.matches(SEARCH_INPUTS)) {
            return (focused.value || '').trim();
        }
        var inputs = form.querySelectorAll(SEARCH_INPUTS);
        for (var i = 0; i < inputs.length; i += 1) {
            if (inputs[i].getClientRects().length) {
                var value = (inputs[i].value || '').trim();
                if (value) {
                    return value;
                }
            }
        }
        return '';
    }

    // Submitted with no engine behind the box. Two ways to get here: the import
    // is still in flight - wireInputs() runs before it resolves - or it failed,
    // and getInstance() drops a rejected promise precisely so the next attempt
    // starts over. Both recover the same way, because start() reads the query
    // back off the visible box once the engine arrives. Without this the box
    // swallows Enter and does nothing at all.
    var starting = false;

    function retryStart() {
        if (starting) {
            return;
        }
        starting = true;
        Promise.resolve(start(currentLang())).then(function () {
            starting = false;
        }, function () {
            starting = false;
        });
    }

    // A query already on screen. Enter on one costs nothing and, more to the
    // point, re-running it would reset the reader back to the first ten results
    // after they had asked for more.
    function alreadyShowing(query) {
        return !!active && query !== '' && active.rendered === query;
    }

    function onSearchKeydown(event) {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            // Mid-composition the arrows are moving through the IME's candidate
            // list, not through our results.
            if (event.isComposing) {
                return;
            }
            // Nothing is highlighted outside 'select', so the arrows keep their
            // normal job of moving the caret through the query.
            if (!highlightEnabled()) {
                return;
            }
            // Rendered rows, not hits: a search whose fragments all failed to
            // load leaves hits behind with nothing on screen to move between,
            // and so does closing the panel. Leave the key alone in both cases
            // so it still moves the caret.
            if (!active || !resultItems().length) {
                return;
            }
            // Same rule as Enter below: a form that posts somewhere is the
            // customer's, and its box's arrow keys are theirs too.
            if (!ownsSubmit(this.form)) {
                return;
            }
            // Otherwise the caret jumps to the far end of the query, which is
            // what an arrow key normally does inside a text box.
            event.preventDefault();
            // Only once the highlight has somewhere to go: ArrowUp on the first
            // result must not reveal a panel with nothing selected in it.
            if (moveHighlight(event.key === 'ArrowDown' ? 1 : -1, event.repeat)) {
                showPanel();
            }
            return;
        }
        if (event.key !== 'Enter') {
            return;
        }
        // Mid-composition Enter belongs to the IME - it is choosing a candidate,
        // not asking for a search, and browsers do not submit the form for it.
        if (event.isComposing) {
            return;
        }
        if (!ownsSubmit(this.form)) {
            return;
        }
        event.preventDefault();
        // Held down, key auto-repeat delivers around 30 of these a second, and
        // without DEBOUNCE_MS collapsing them each one would run a whole search.
        if (event.repeat) {
            return;
        }
        var behaviour = enterKeyBehaviour();
        // "Disable Enter key". Results are already on screen from typing, so
        // the key has nothing left to do - but preventDefault above still has
        // to stand, or the form reloads the page.
        if (behaviour === 'none') {
            return;
        }
        submitQuery((this.value || '').trim(), behaviour === 'select');
    }

    /*
     * What a submitted query does, shared by Enter and by the magnifier button.
     * `openResult` is set for Enter, which follows the highlighted result when
     * the panel already answers the query.
     */
    function submitQuery(query, openResult) {
        if (alreadyShowing(query)) {
            if (openResult && openHighlighted()) {
                return;
            }
            showPanel();
            return;
        }
        if (!active && query !== '') {
            retryStart();
            return;
        }
        applyQuery(query, NO_DEBOUNCE);
    }

    /*
     * Follow the highlighted result, reporting whether there was one.
     *
     * click(), because the AJAX variant listens for clicks on result links to
     * swap .site-content in place, and buildUi() closes the panel off the same
     * event when the link points at the page already open.
     */
    function openHighlighted() {
        var link = activeResultLink();
        if (!link) {
            return false;
        }
        link.click();
        return true;
    }

    // Not covered by the keydown handler above: the magnifier button submits
    // with no keystroke at all.
    function onSearchSubmit(event) {
        event.preventDefault();
        submitQuery(submittedQuery(this), false);
    }

    // Forward Paligo's existing search input(s) to Pagefind. The handlers always
    // drive whichever mount is active, so they follow language switches
    // automatically.
    //
    // Marked per element: the AJAX variant replaces the toolbar - search box and
    // all - on every topic click (see watchForContentSwap), so the fresh box
    // needs binding while the boxes outside that region must not be bound twice.
    // The form carries a mark of its own: several boxes can share one form, so
    // the mark has to sit where the listener does or the second box would bind
    // submit a second time.
    function wireInputs() {
        Array.prototype.forEach.call(document.querySelectorAll(SEARCH_INPUTS), function (input) {
            if (!input.paligoSearchInputWired) {
                input.paligoSearchInputWired = true;
                input.addEventListener('input', onSearchInput);
                input.addEventListener('keydown', onSearchKeydown);
            }
            var form = input.form;
            if (form && !form.paligoSearchFormWired && ownsSubmit(form)) {
                form.paligoSearchFormWired = true;
                form.addEventListener('submit', onSearchSubmit);
            }
        });
    }

    /* -------------------------------------------------------------------
     * Wiring
     * ------------------------------------------------------------------- */

    function mountFor(lang) {
        // The portal has one mount per language (#search-pagefind-<lang>,
        // emitted by html5.pagefind.xsl - the <lang> there must match the code
        // portalLanguage carries); content pages have exactly one.
        var mount = document.getElementById('search-pagefind-' + lang);
        if (mount) {
            return mount;
        }
        // The by-class fallback below is only right where there is a single
        // mount. On the portal it would return the FIRST language's block and
        // drive a language the reader is not looking at, so bail instead.
        if (document.querySelector('[data-portal-language]')) {
            return null;
        }
        return document.querySelector('.paligo-search');
    }

    function start(lang) {
        var mount = mountFor(lang);
        if (!mount) {
            return null;
        }
        // Before the engine: the import below can take a while on a cold cache,
        // and typing in that window is picked up by visibleQuery() afterwards.
        wireInputs();

        // Returned for retryStart(), which needs to know when this attempt is
        // done before it will allow another.
        return getInstance(lang).then(function (ready) {
            if (!ready) {
                return;   // engine unavailable; the page keeps working without search
            }
            // A later switch may have already moved on.
            if (currentLang() !== lang) {
                return;
            }
            // Resolved again: on the AJAX variant the mount found above may
            // have been replaced while the engine was loading, and the detached
            // one would give us a UI no reader can see.
            var live = mountFor(lang);
            if (!live) {
                return;
            }
            buildUi(live, lang, ready);
            // Anything typed while the engine was still loading, read from the
            // visible box so a portal language switch - which swaps in that
            // language's own, empty box - does not leave results showing.
            var typed = visibleQuery();
            if (typed) {
                showPanel();
                runSearch(typed, DEBOUNCE_MS);
            }
        });
    }

    // Portal language switch hook. html5-2-portal.js calls addSearch() after
    // changing portalLanguage (the same contract the Fuse/Coveo/Algolia engines
    // implement).
    // EXTERNAL: nothing in this file calls addSearch() - do not delete it as
    // "unused"; the portal script depends on it.
    window.addSearch = function addSearch() {
        var lang = currentLang();
        if (active && active.lang === lang) {
            return;
        }
        // Release the block we were searching before repointing at the new
        // language's, or a switch mid-search would strand the marker and leave
        // that language's portal cards permanently hidden.
        hidePanel();
        // Dropped here rather than in start()'s callback, which only lands once
        // the new language's index has imported and its wasm has loaded. The
        // portal focuses the search box on switch, so typing inside that window
        // is likely, and with `active` still on the old language the keystroke
        // would search THAT index and open a panel no later hidePanel() can
        // close. This also fails closed when start() bails outright.
        active = null;
        start(lang);
    };

    /*
     * The help-center AJAX variant (js/html5-2-ajax.js, used when $is.ajax is
     * set) opens a clicked topic without a page load, by replacing every child
     * of .site-content. The template puts our mount, the results container,
     * #topic-content and the toolbar's search box inside it, so all four go.
     * Nothing tells us: the only thing re-run afterwards is that file's own
     * initSearchField(), which rewires the theme-2 magnifier icon and nothing
     * else. Unwatched, the state above keeps pointing at detached nodes and
     * search stays dead until a full page load. Hence this observer.
     *
     * The addSearch() html5-2-ajax.js calls at the end of every loadContent()
     * cannot stand in for it: that is the language-switch hook, and it
     * early-returns while the language is unchanged - which a topic click always
     * is. Do not remove either half without reworking the other.
     */
    function watchForContentSwap() {
        var container = document.querySelector('.site-content');
        if (!container || typeof MutationObserver === 'undefined') {
            return;
        }
        // Direct children only: our own rendering happens deeper, inside the
        // mount, so it cannot set this off.
        new MutationObserver(resync).observe(container, { childList: true });
    }

    function resync() {
        // Themes whose search box sits in the toolbar just lost it; themes with
        // it in the header or sidebar are already wired and are skipped.
        wireInputs();
        if (!active || document.contains(active.mount)) {
            return;
        }
        var mount = mountFor(active.lang);
        if (!mount) {
            active = null;
            return;
        }
        // The TOC anchors breadcrumbs are read from went with the old markup, so
        // index the live ones again.
        tocLinks = null;
        // Rebuilt, not repointed: every node we update lives inside the mount,
        // so they were all replaced too. The engine instance is untouched.
        buildUi(mount, active.lang, {
            pf: active.pf,
            allFilters: active.allFilters,
            pages: active.pages
        });
    }

    function init() {
        start(currentLang());
        watchForContentSwap();
    }

    if (document.readyState !== 'loading') {
        init();
    } else {
        document.addEventListener('DOMContentLoaded', init);
    }
}());
