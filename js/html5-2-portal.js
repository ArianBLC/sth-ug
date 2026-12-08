// IE doesn't support URLSearchParams, so use this function:
var lang = getQueryParam("lang");
if (lang) {
    portalLanguage = escapeHtml(lang);
}

$(document).ready(function () {

    //Only show the current language
    showCurrentLanguage(portalLanguage);
    $("*[data-portal-language='" + portalLanguage + "'] .dropup.languages .dropdown-toggle").html(escapeHtml($('*[data-portal-language="' + portalLanguage + '"] .language-item[lang="' + portalLanguage + '"]').text()) + ' <b class="caret"></b>');

    $(".language-item").click(function (e) {
        e.preventDefault();
        portalLanguage = $(this).attr('lang');
        $("*[data-portal-language='" + portalLanguage + "'] .dropup.languages .dropdown-toggle").html(escapeHtml($(this).text()) + ' <b class="caret"></b>');
        showCurrentLanguage(portalLanguage);
        addSearch();
    });

    $(".category-more-toc").click(function (e) {
        e.preventDefault();
        $("*[data-portal-language='" + portalLanguage + "'] .portal-single-publication:not(:lt(" + categoriesShown + "))").toggle();
        $(this).find('.toggle-label').toggle();
    });

    //Show/hide more toc entries for featured contents section
    $(".more-toc").prev("ul").find("> li:not(:lt(" + shown + "))").hide();
    $(".more-toc").click(function (e) {
        e.preventDefault();
        var ul = $(this).prev("ul");
        ul.find("> li:not(:lt(" + shown + "))").toggle();
        //Featured sub topics show/hide
        $(this).find('.toggle-label').toggle();
    });

    $("input.search-field").focus();
});

function initChecklist(){
    //Not used for portal
}

function showCurrentLanguage(portalLanguage) {
    $("*[data-portal-language]").hide();
    var $portal_content = $('.portal-content');
    $portal_content.hide();
    if ($portal_content.length === 1) {$portal_content.show();}
    $("*[data-portal-language='" + portalLanguage + "']").closest('.portal-content').addBack().show();
    //Show/hide more category panels, only for the current language
    $("*[data-portal-language='" + portalLanguage + "'] .portal-single-publication:not(:lt(" + categoriesShown + "))").hide();
    var pageUrl = '?lang=' + portalLanguage;

    // add query params to url
    var queryParams = getQueryParams();
    queryParams.delete('lang');
    var queryString = getQueryString(queryParams);

    if (queryString.length) {
        pageUrl = pageUrl + "&" + queryString;
    }

    pageUrl += window.location.hash;

    var pageTitle = languageTitleMap[portalLanguage];
    if (pageTitle) {$("html head title").text(pageTitle);}
    window.history.replaceState('', '', pageUrl);
}

function getQueryParam(variable)
{
    var queryParams = getQueryParams();
    return queryParams.get(variable);
}

function getQueryParams()
{
    const queryString = window.location.search.substring(1);
    const queryPairs = queryString.split("&");
    const queryParams = new Map();

    for (const pair of queryPairs) {
        const [key, value] = pair.split("=");
        if (key && value) {
            queryParams.set(decodeURIComponent(key), decodeURIComponent(value));
        }
    }

    return queryParams;
}

function getQueryString(queryParams)
{
    var parameters = [];

    for (const [key, value ] of queryParams) { 
        if (value !== undefined) {
            parameters.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
        }
    }

    return parameters.join('&');
}

/**
 * Escape user input in order to prevent XSS attacks
 *
 * @param unsafe
 * @returns {*}
 */
function escapeHtml(unsafe) {
    if (! unsafe) {
        return unsafe;
    }
    return unsafe
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}
