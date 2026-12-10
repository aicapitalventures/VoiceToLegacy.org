'use strict';
// BR-02: deterministic in-memory domain. The browser is not a trusted authorization boundary.
const VTLDomain = (() => {
  const V = VTLValidation;
  const clone = value => JSON.parse(JSON.stringify(value));
  const freeze = value => { if(value && typeof value==='object' && !Object.isFrozen(value)){Object.freeze(value);Object.values(value).forEach(freeze);}return value; };
  const current = s => {for(let i=0;i<STEPS.length;i++)if(!s.done.includes(i))return i;return STEPS.length;};
  const manifest = s => s.chapters.map(c=>({id:c.id,version:c.version}));
  const fingerprint = s => JSON.stringify(manifest(s));
  const active = (s,kind) => s.records.filter(r=>r.kind===kind).at(-1);
  const record = (s,kind,data={}) => {const r={id:`${s.projectId}:${++s.sequence}`,projectId:s.projectId,kind,synthetic:true,...clone(data)};s.records.push(r);return r.id;};
  const event = (s,message) => {s.events.unshift(message);record(s,'activity',{message});};
  const done = (s,i) => {V.require(i<=current(s),'Complete the preceding milestone first.');if(!s.done.includes(i)){s.done.push(i);event(s,'Demo milestone: '+STEPS[i]);}};
  const invalidate = (s,from) => {
    const removed=s.done.filter(x=>x>=from);s.done=s.done.filter(x=>x<from);
    if(from<=9)s.manuscriptApproved=false;
    if(from<=10)s.productionApproved=false;
    if(from<=11){s.authorRelease=false;s.publisherRelease=false;}
    s.delivered=false;
    record(s,'invalidation',{from,removed,manifest:manifest(s)});
  };
  const chapters = s => VTLDemoAdapter.createChapters(CHAPTERS).map((c,i)=>({...c,id:`${s.projectId}:g${s.generation}:ch${i+1}`,version:1,approved:false,revisions:[],history:[]}));
  const snapshot = s => clone({version:s.sourceVersion,name:s.name,title:s.title,goal:s.goal,responses:s.responses,responseModes:s.responseModes,deep:s.deep,path:s.path,destination:s.destination,agreedDestination:s.agreedDestination,chapters:s.chapters});
  const upstream = (s,from) => {
    if(!s.done.some(i=>i>=from))return;
    const old=snapshot(s);s.archives.push(old);record(s,'source-archive',old);s.sourceVersion++;
    invalidate(s,from);
    if(from<=2)s.consents=[false,false,false];
    if(from<=4)s.rights=false;
    s.generation++;s.chapters=chapters(s);s.productionReady=false;s.sourceConfirmed=false;s.outlineConfirmed=false;
  };
  const gates={project:0,response:1,heard:2,path:3,agreement:4,deep:5,architecture:6,produce:7,revision:8,resolve:8,chapterApproval:8,finish:8,manuscript:9,production:10,destination:11,release:11,deliver:12};
  function create(projectId='VTL-DEMO-001',sample=false){
    V.require(/^VTL-DEMO-\d+$/.test(projectId),'Invalid synthetic project ID.');
    let s={projectId,synthetic:true,sequence:0,records:[],generation:1,name:'Mara Ellison (fictional)',title:'The Things We Carry',goal:'Private family legacy',done:[],sourceVersion:1,archives:[],responses:Array(6).fill(''),responseModes:Array(6).fill('written'),consents:[false,false,false],path:'',destination:'private',agreedDestination:null,rights:false,deep:'',sourceConfirmed:false,outlineConfirmed:false,productionReady:false,chapters:[],manuscriptApproved:false,productionApproved:false,authorRelease:false,publisherRelease:false,delivered:false,events:[]};
    s.chapters=chapters(s);event(s,'Fictional project created for review.');
    if(sample){const send=(type,data)=>{s=dispatch(s,type,data);};send('project',{name:s.name,title:s.title,goal:s.goal});PROMPTS.forEach((p,i)=>send('response',{index:i,text:SAMPLE_RESPONSES[i],mode:'voice'}));send('heard',{controls:[true,true,true]});send('path',{path:'Standard',destination:'private'});send('agreement',{confirmed:true});send('deep',{text:'Sunday conversations and family traditions.'});send('architecture',{source:true,outline:true});send('produce',{});send('chapterApproval',{index:0,chapterId:s.chapters[0].id,version:1});s=clone(s);event(s,'Fictional sample project loaded.');}
    return freeze(s);
  }
  function dispatch(previous,type,d={}){
    V.require(Object.hasOwn(gates,type),'Unknown workflow command.');V.require(previous.synthetic===true,'Synthetic projects only.');
    V.require(gates[type]<=current(previous),'Complete the preceding milestone first.');
    const s=clone(previous);let c,i,t,mode;
    switch(type){
      case 'project':{
        const name=V.text(d.name,80,'Fictional name'),title=V.text(d.title,100,'Title'),goal=V.oneOf(d.goal,['Private family legacy','Explore public publication','Undecided'],'goal');
        if(name!==s.name||title!==s.title||goal!==s.goal)upstream(s,1);
        Object.assign(s,{name,title,goal});record(s,'project-details',{name,title,goal,sourceVersion:s.sourceVersion});done(s,0);break;}
      case 'response':
        i=V.index(d.index,PROMPTS.length);t=V.text(d.text,3000,'Fictional response');mode=V.oneOf(d.mode,['voice','written'],'response mode');
        if(t!==s.responses[i]||mode!==s.responseModes[i]){upstream(s,2);s.responses[i]=t;s.responseModes[i]=mode;record(s,'discovery-response',{promptId:PROMPTS[i][0],revision:s.records.filter(r=>r.kind==='discovery-response'&&r.promptId===PROMPTS[i][0]).length+1,text:t,mode,sourceVersion:s.sourceVersion});}
        if(s.responses.every(Boolean))done(s,1);break;
      case 'heard':
        V.require(Array.isArray(d.controls)&&d.controls.length===3&&d.controls.every(x=>x===true),'Select all three simulated purpose controls to continue.');
        if(d.controls.some((x,j)=>x!==s.consents[j]))upstream(s,3);
        s.consents=[...d.controls];record(s,'permissions',{sourceVersion:s.sourceVersion,purposes:['SOURCE_STORAGE','DETERMINISTIC_SOURCE_ANALYSIS','AUTHOR_CORRECTION_PROCESSING'],publicEffective:false});record(s,'source-review',{sourceVersion:s.sourceVersion,responses:clone(s.responses)});done(s,2);break;
      case 'path':{
        const path=V.oneOf(d.path,['Standard','No-Upfront'],'pathway'),destination=V.oneOf(d.destination,['private','public'],'delivery intent');
        if(path!==s.path||destination!==s.agreedDestination){upstream(s,4);s.rights=false;s.destination=destination;}s.path=path;s.agreedDestination=destination;record(s,'pathway',{path,destination});done(s,3);break;}
      case 'agreement':V.confirmed(d.confirmed,'Confirm the fictional rights review first.');s.rights=true;record(s,'agreement-review',{path:s.path,destination:s.agreedDestination,sourceVersion:s.sourceVersion,executed:false});done(s,4);break;
      case 'deep':t=V.text(d.text,2000,'Fictional follow-up',true);if(t!==s.deep)upstream(s,6);s.deep=t;record(s,'deeper-discovery',{text:t,sourceVersion:s.sourceVersion});done(s,5);break;
      case 'architecture':V.confirmed(d.source,'Confirm both the source and sample architecture.');V.confirmed(d.outline,'Confirm both the source and sample architecture.');s.sourceConfirmed=true;s.outlineConfirmed=true;record(s,'architecture',{sourceVersion:s.sourceVersion,generation:s.generation,source:snapshot(s),outline:VTLDemoAdapter.describeArchitecture(CHAPTERS)});done(s,6);break;
      case 'produce':V.require(s.sourceConfirmed&&s.outlineConfirmed&&s.rights&&s.consents.every(Boolean),'Source, architecture and purpose controls are required.');if(!s.productionReady){s.productionReady=true;record(s,'manuscript-created',{sourceVersion:s.sourceVersion,manifest:manifest(s),chapters:s.chapters});done(s,7);}break;
      case 'revision':
        i=V.index(d.index,s.chapters.length);c=s.chapters[i];V.require(d.chapterId===c.id&&d.version===c.version,'Stale chapter identity or version.');t=V.text(d.text,2000,'Fictional revision request');mode=V.oneOf(d.mode,['typed','voice'],'revision mode');
        c.revisions.push({id:record(s,'revision-request',{chapterId:c.id,version:c.version,text:t,mode}),text:t,mode,version:c.version,status:'Requested'});c.approved=false;invalidate(s,8);event(s,'Sample revision requested for chapter '+(i+1));break;
      case 'resolve':
        i=V.index(d.index,s.chapters.length);c=s.chapters[i];V.require(d.chapterId===c.id&&d.version===c.version,'Stale chapter identity or version.');V.require(c.revisions.some(r=>r.status==='Requested'),'No unresolved revision.');t=V.text(d.text,50000,'Changed fictional chapter text');V.require(t!==c.text.join('\n\n'),'Enter a changed fictional chapter text before creating a new version.');
        c.history.push({version:c.version,title:c.title,text:[...c.text]});c.text=t.split(/\n\s*\n/).filter(Boolean);if(i===0&&t.includes('On her porch'))c.title='The Sunday Porch';const requestIds=c.revisions.filter(r=>r.status==='Requested').map(r=>r.id);c.version++;c.revisions.forEach(r=>{if(r.status==='Requested'){r.status='Simulated response';r.resolvedVersion=c.version;}});c.approved=false;record(s,'revision-resolution',{chapterId:c.id,requestIds,version:c.version,title:c.title,text:c.text});invalidate(s,8);event(s,'Simulated revision response available for chapter '+(i+1));break;
      case 'chapterApproval':i=V.index(d.index,s.chapters.length);c=s.chapters[i];V.require(d.chapterId===c.id&&d.version===c.version,'Stale chapter identity or version.');V.require(!c.revisions.some(r=>r.status==='Requested'),'Resolve the sample revision first.');if(!c.approved){c.approved=true;record(s,'chapter-approval',{role:'fictional-author',chapterId:c.id,version:c.version});event(s,'Sample chapter '+(i+1)+' v'+c.version+' approved.');}break;
      case 'finish':V.require(s.chapters.every(x=>x.approved&&!x.revisions.some(r=>r.status==='Requested')),'Approve all current chapter versions first.');done(s,8);break;
      case 'manuscript':V.confirmed(d.confirmed,'Explicit approval of all reviewed sample chapters is required.');V.require(s.done.includes(8)&&s.chapters.every(x=>x.approved),'Approve all current chapter versions first.');if(!s.manuscriptApproved){s.manuscriptApproved=true;record(s,'manuscript-approval',{role:'fictional-author',manifest:manifest(s),fingerprint:fingerprint(s)});done(s,9);}break;
      case 'production':V.confirmed(d.confirmed,'Approve the manuscript and confirm the sample production review.');V.require(s.manuscriptApproved&&active(s,'manuscript-approval')?.fingerprint===fingerprint(s),'Current manuscript approval required.');if(!s.productionApproved){s.productionApproved=true;record(s,'production-approval',{role:'fictional-reviewer',fingerprint:fingerprint(s),manuscriptApproval:active(s,'manuscript-approval').id});done(s,10);}break;
      case 'destination':t=V.oneOf(d.destination,['private','public'],'delivery choice');if(t!==s.destination){s.destination=t;invalidate(s,11);record(s,'release-intent',{destination:t,agreedDestination:s.agreedDestination});}break;
      case 'release':V.confirmed(d.author,'Both separate fictional confirmations are required.');V.confirmed(d.publisher,'Both separate fictional confirmations are required.');V.require(s.productionApproved&&active(s,'production-approval')?.fingerprint===fingerprint(s),'Current production approval required.');if(!s.done.includes(11)){s.authorRelease=true;s.publisherRelease=true;const data={fingerprint:fingerprint(s),destination:s.destination,productionApproval:active(s,'production-approval').id};record(s,'author-release',{role:'fictional-author',...data});record(s,'publisher-release',{role:'fictional-publisher',...data});done(s,11);}break;
      case 'deliver':V.require(s.authorRelease&&s.publisherRelease&&['author-release','publisher-release'].every(k=>active(s,k)?.fingerprint===fingerprint(s)&&active(s,k)?.destination===s.destination),'Separate current delivery confirmations required.');if(!s.delivered){s.delivered=true;record(s,'delivery',{destination:s.destination,manifest:manifest(s),authorRelease:active(s,'author-release').id,publisherRelease:active(s,'publisher-release').id});done(s,12);}break;
    }
    return freeze(s);
  }
  function delivery(s){const a=active(s,'author-release'),p=active(s,'publisher-release'),d=active(s,'delivery'),production=active(s,'production-approval');V.require(s.delivered&&s.done.includes(12)&&s.productionApproved&&s.authorRelease&&s.publisherRelease&&production?.fingerprint===fingerprint(s)&&[a,p].every(r=>r?.fingerprint===fingerprint(s)&&r.destination===s.destination&&r.productionApproval===production.id)&&d?.destination===s.destination&&d.authorRelease===a.id&&d.publisherRelease===p.id&&JSON.stringify(d.manifest)===fingerprint(s),'Current fictional delivery is not approved.');return VTLDemoAdapter.delivery(s);}
  return Object.freeze({create,dispatch,current,manifest,delivery});
})();
