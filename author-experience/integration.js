'use strict';
// Deliberately synchronous, fixture-only adapter. No API URLs, credentials, network or Engine logic.
const VTLDemoAdapter = Object.freeze({
  createChapters(fixtures) {
    return fixtures.map(c => ({title:c.title,text:[...c.text]}));
  },
  describeArchitecture(fixtures) {
    return {kind:'synthetic-fixed-outline', chapters:fixtures.map(c=>c.title)};
  },
  delivery(project) {
    return 'SYNTHETIC DEMONSTRATION — NOT A PUBLISHED BOOK\n'+project.title+'\n'+project.name+' (demo project)\n\n'+project.chapters.map((c,i)=>'Chapter '+(i+1)+': '+c.title+' (sample v'+c.version+')\n\n'+c.text.join('\n\n')).join('\n\n');
  }
});
