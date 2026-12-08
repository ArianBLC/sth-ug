// PostHog initialization
!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.async=!0,p.src=s.api_host+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="capture identify alias people.set people.set_once set_config register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset isFeatureEnabled onFeatureFlags getFeatureFlag getFeatureFlagPayload reloadFeatureFlags group updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures getActiveMatchingSurveys getSurveys onSessionId".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);
posthog.init('phc_Nr5wykcOf1pQCtjcaQ4seoF3PITdNU8BVwf881HEI5L',{api_host:'https://anltcs.laerdal.com', ui_host: 'https://eu.posthog.com'});


// Your existing code
$(document).on("ajaxComplete DOMContentLoaded",function(){
  const sectionId=$("section[data-permalink]").attr("data-legacy-id") || $("section[data-permalink]").attr("id") || $("section[class='article']").attr("id");
  if(sectionId===undefined){return}
  const currentSectionLang=$("section[data-permalink]").attr("lang") || $("section[class='article']").attr("lang");
  if($("section[class='article']").attr("id")){
    langIndex[sectionId] = new Map();
    const langKeys = Object.keys(langShortToLong);
    langKeys.map(function(language){
      return langIndex[sectionId][language] = "" + language + "/index-" + language + ".html";
    });
  }
  
  const currentSectionLangIndex=langIndex[sectionId];
  const currentSectionLanguages=Object.keys(currentSectionLangIndex);
  const $insertLanguageSwitchBefore=$(".site-footer .inner .publication-date");
  let relativePrefix="../";
  relativePrefix+=$("#topic-content section").attr("data-relative-prefix")||"";
  const languageItems=currentSectionLanguages.map(function(language){
    return`
  <li>
      <a
          class="language-item dropdown-item"
          lang="${language}"
          href="${relativePrefix+currentSectionLangIndex[language]}"
          >
          ${langShortToLong[language]}
      </a>
  </li>
  `});const languageSwitch=`
  <div xmlns="http://www.w3.org/1999/xhtml" class="dropup languages pull-right col-md-2">
      <button data-toggle="dropdown" class="dropdown-toggle btn btn-default">
          ${langShortToLong[currentSectionLang]}
          <b class="caret"></b>
      </button>
      <ul class="dropdown-menu">
          ${languageItems.join("")}
      </ul>
  </div>
  `;
  if($("footer button.dropdown-toggle").length<1){
    $insertLanguageSwitchBefore.before(languageSwitch)
  }
  });// JavaScript Document

window.addEventListener("load", function () { 
  function addIdToButton() { 
    // Select the button with the specified class 
    var buttonElements = document.getElementsByClassName('dropup languages pull-right col-md-2'); 

    // Check if any element with the specified class exists 
    if (buttonElements.length > 0) { 
      // Add the id 'yourIdHere' to the first button in the collection 
      buttonElements[0].id = 'yourIdHere'; 
      console.log("Id 'yourIdHere' added to the button."); 
    } else { 
      console.error("Button element not found with the specified class."); 
    } 
  } 

  // Execute the function to add an id to the button 
  addIdToButton(); 
}); 

window.addEventListener("load", function () { 
  function addIdToButton() { 
    // Select the button with the specified class 
    var buttonElements = document.getElementsByClassName('toolbar-tools'); 

    // Check if any element with the specified class exists 
    if (buttonElements.length > 0) { 
      // Add the id 'yourIdHere' to the first button in the collection 
      buttonElements[0].id = 'yourIdHere2'; 
      console.log("Id 'yourIdHere' added to the button."); 
    } else { 
      console.error("Button element not found with the specified class."); 
    } 
  } 

  // Execute the function to add an id to the button 
  addIdToButton(); 
}); 

window.addEventListener("load", function () { 

  // Function to move the element with ID 'yourIdHere' behind the element with ID 'yourIdHere2' 
  function moveElementBehind() { 
    var yourElement = document.getElementById('yourIdHere'); 
    var referenceElement = document.getElementById('yourIdHere2'); 

    // Check if both elements exist 
    if (yourElement && referenceElement) { 
      // Move 'yourElement' behind 'referenceElement' 
      referenceElement.parentNode.insertBefore(yourElement, referenceElement.nextSibling); 
      console.log("Element with ID 'yourIdHere' moved behind the element with ID 'yourIdHere2'."); 
    } else { 
      console.error("Either 'yourElement' or 'referenceElement' not found."); 
    } 
  } 

  // Execute the function to move the element 
  moveElementBehind(); 
}); 

window.addEventListener("load", function () { 
  // Function to change the class name 
  function changeClassName() { 
    // Select the element by ID 
    var yourElement = document.getElementById('yourIdHere'); 

    // Check if the element exists 
    if (yourElement) { 
      // Change the class name 
      yourElement.className = 'dropdown languages pull-right col-md-2'; 
      console.log("Class name changed successfully."); 
    } else { 
      console.error("Element with ID 'yourIdHere' not found."); 
    } 
  } 

  // Execute the function to change the class name 
  changeClassName(); 
});
