/**
 * Session operation vocabulary (Alpha.6): split out of session.ts so discovery
 * (capabilities/describe) can build the full registry without importing the
 * Broker, the native worker, or three.js. Pure data; no imports at all.
 * session.ts re-exports `operations` for existing callers.
 */
type Spec={about:string,args:Record<string,string>,kind:'read'|'edit'|'file'|'job'|'session'};
const spec=(about:string,args:Record<string,string>={},kind:Spec['kind']='session'):Spec=>({about,args,kind});
const pin={'if_sha256?':'also pin the SHA256 of the active native checkpoint'};
export const operations:Record<string,Spec>={
  session_list:spec('List committed named scratch sessions.',{'offset?':'0-based','limit?':'1..40'},'read'),
  session_create:spec('Start blank or fork a read-only native project; retain an immutable baseline.',{name:'lowercase slug, 1..48',brief:'{request, direction?, requirements?, references?, components?, proportions?, materials?, animation?, performance?, acceptance?, limitations?}','source?':'existing project basename'}),
  session_resume:spec('Verify a durable journal and load a scratch checkpoint. No approval survives.',{name:'session slug','recover_version?':'older checkpoint, creating a new undo root; prior versions remain addressable',...pin}),
  session_status:spec('Report head, fork, journal and limits; optionally include the creative brief.',{'brief?':'boolean'},'read'),
  session_history:spec('Read version and evidence journal newest first.',{'offset?':'0-based','limit?':'1..40','versions_only?':'boolean','detail?':'boolean'},'read'),
  session_checkpoint:spec('Label the current durable revision.',{label:'1..120 characters',...pin}),
  session_restore:spec('Restore a complete earlier checkpoint as a new revision.',{version:'0-based snapshot index',...pin}),
  session_undo:spec('Restore one leaf object’s placement, visibility, name and material link only.',{version:'0-based snapshot index',object_id:'stable ID',...pin}),
  session_revalidate:spec('Re-run a saved proposal request against this unchanged revision; new review and approval required.',{proposal_id:'expired or interrupted ID',...pin}),
  session_record:spec('Journal a defect, correction plan, limitation, or external verification.',{kind:'defect|plan|correction|verification|limitation',note:'brief observation','object_id?':'component ID','evidence_step?':'earlier journal step',...pin}),
  session_review:spec('Attach actual external visual observations for the current rendered revision.',{reviewer:'reviewer label',evidence_step:'current inspection, delivery or correction record',ratings:'all eight criteria from session_status.visual_contract, each a written observation',decision:'accept|revise|blocked',...pin}),
  session_audit:spec('Run bounded technical acceptance checks. Not artistic approval.',{'required?':'object IDs, defaults to brief.components','proportions?':'[{id,min:[x,y,z],max:[x,y,z]}] world bounds','contacts?':'[{id,ground,tolerance}] in world Y','no_overlap?':'[[objectA,objectB]] world bounds','view?':'named inspection view, default front','camera_id?':'native camera ID','require_animation?':'boolean','max_triangles?':'unique mesh budget',...pin}),
  session_refine:spec('Try bounded local translations against a measurable defect. Commit only a passing candidate.',{object_id:'unlocked, unparented leaf mesh',goal:'visibility|contact','view?':'front, right, top or isometric','min_pixels?':'visible pixels at 320x320','ground?':'floor Y, default 0','offsets?':'1..6 alternative XYZ offsets from original position',...pin})
};
