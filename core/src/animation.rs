//! Versioned animation records in scene.metadata.animation. Validation also runs on
//! project open, so external edits cannot leave stale bind tables or orphaned tracks.
use crate::{edit::Changes, keys, model::{check_id, Scene}, required, valid, Error, Result};
use serde::{Serialize, Deserialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

type V = [f64; 3];
const MAX_BYTES: usize = 1_572_864;
const MAX_KEYS: usize = 24_000;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Animation {
    version:u32, active:String, rigs:Vec<Rig>, clips:Vec<Clip>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Rig {
    id:String, root:String, bones:Vec<Bone>, skins:Vec<Skin>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Bone {
    id:String,
    #[serde(skip_serializing_if="Option::is_none")]
    min:Option<V>,
    #[serde(skip_serializing_if="Option::is_none")]
    max:Option<V>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Skin {
    target:String, joints:Vec<u16>, weights:Vec<f64>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Clip {
    id:String, name:String, duration:f64, r#loop:bool, tracks:Vec<Track>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Track {
    target:String, channel:String, interpolation:String, keys:Vec<Key>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Key { time:f64, value:V }

fn in_range(v:V, limit:f64)->bool {
    v.iter().all(|n|n.is_finite() && n.abs()<=limit)
}
fn rotation_ok(b:&Bone, v:V)->bool {
    in_range(v,64.) && (0..3).all(|i|v[i]>=b.min.unwrap_or([-64.;3])[i]&&v[i]<=b.max.unwrap_or([64.;3])[i])
}
fn decode(v:&Value)->Result<Animation> {
    valid(serde_json::to_vec(v)?.len()<=MAX_BYTES,"animation exceeds 1.5 MiB budget")?;
    Ok(serde_json::from_value(v.clone())?)
}

pub(crate) fn validate(s:&Scene)->Result<()> {
    let Some(data)=s.metadata.get("animation") else {return Ok(())};
    let a=decode(data)?;
    valid(a.version==1,"unsupported animation version")?;
    valid(a.rigs.len()<=16 && (1..=64).contains(&a.clips.len()),"animation requires 1..64 clips and at most 16 rigs")?;
    let objects:HashMap<_,_>=s.objects.iter().map(|o|(o.id.as_str(),o)).collect();
    let object=|id:&str| objects.get(id).copied().ok_or_else(||Error::invalid(format!("missing animation node: {id}")));
    let mut joints=HashMap::new();
    let mut skin_targets=HashSet::new();
    let mut rig_ids=HashSet::new();
    let mut skin_vertices=0usize;
    for rig in &a.rigs {
        check_id(&rig.id)?;
        valid(rig_ids.insert(&rig.id) && object(&rig.root)?.kind=="group","duplicate rig or invalid rig root")?;
        valid((1..=128).contains(&rig.bones.len()) && rig.skins.len()<=64, "rig joint or mesh limit exceeded")?;
        let mut seen=HashSet::new();
        for (i,b) in rig.bones.iter().enumerate() {
            let o=object(&b.id)?;
            let parent=o.parent_id.as_deref().unwrap_or("");
            valid(b.id!=rig.root && o.kind=="group" && joints.insert(b.id.as_str(),b).is_none(),
                  "each joint must reference a unique group different from the rig root")?;
            valid(if i==0 {parent==rig.root} else {seen.contains(parent)}, "joint hierarchy must be single-rooted, parents first")?;
            seen.insert(b.id.as_str());
            valid(o.transform.scale==[1.;3]&&in_range(o.transform.position,10_000.),"joint bind transform is unbounded or scaled")?;
            valid(in_range(b.min.unwrap_or([0.;3]),64.) && in_range(b.max.unwrap_or([0.;3]),64.) && rotation_ok(b,o.transform.rotation),"joint bind pose violates limits")?;
        }
        for skin in &rig.skins {
            let o=object(&skin.target)?;
            valid(o.parent_id.as_deref()==Some(rig.root.as_str()) && o.kind=="mesh" &&
                o.transform.position==[0.;3] && o.transform.rotation==[0.;3] && o.transform.scale==[1.;3],
                "skin must be an identity mesh in rig space")?;
            let mesh=s.object_mesh(&skin.target)?;
            let n=mesh.evaluated()?.mesh.vertices.len();
            skin_vertices+=n;
            valid(skin_vertices<=30_000 && skin_targets.insert(skin.target.as_str()),"skin repeated or skin vertex budget exceeded")?;
            valid(s.objects.iter().filter(|node| node.mesh_id==o.mesh_id).count()==1,"skin mesh must have a private vertex buffer")?;
            valid(skin.joints.len()==4*n && skin.weights.len()==4*n, "four influences required for every evaluated vertex")?;
            valid(skin.joints.iter().all(|&j|usize::from(j)<rig.bones.len()),"joint index exceeds skeleton")?;
            valid(skin.weights.chunks_exact(4).all(|w| w.iter().all(|v|(0.0..=1.0).contains(v)) &&
                (w.iter().sum::<f64>()-1.).abs()<=1e-6), "skin weights must be finite, nonnegative and normalized")?;
        }
    }
    let mut clip_ids=HashSet::new();
    let mut nkeys=0usize;
    for c in &a.clips {
        check_id(&c.id)?;
        valid(clip_ids.insert(c.id.as_str()) && !c.name.trim().is_empty() && c.name.len()<=128 && !c.name.chars().any(char::is_control),"duplicate clip or invalid name")?;
        valid((0.001..=3600.).contains(&c.duration) && (1..=512).contains(&c.tracks.len()),"invalid clip duration or track count")?;
        let mut channels=HashSet::new();
        for t in &c.tracks {
            let o=object(&t.target)?;
            valid(!skin_targets.contains(t.target.as_str()) && channels.insert((&t.target,&t.channel)),"duplicate track or animated skin mesh; animate its skeleton instead")?;
            valid(matches!(t.channel.as_str(),"position"|"rotation"|"scale") || (t.channel=="target"&&matches!(o.kind.as_str(),"camera"|"light")), "invalid channel for object type")?;
            valid(matches!(t.interpolation.as_str(),"linear"|"step"|"smooth"),"unsupported interpolation")?;
            nkeys+=t.keys.len();
            valid(nkeys<=MAX_KEYS&&!t.keys.is_empty(),"missing keys or key budget exceeded")?;
            let mut prev=-1.;
            for k in &t.keys {
                valid((0.0..=c.duration).contains(&k.time) && k.time>prev && (k.time as f32)>(prev as f32), "keys must have ordered, unique times within duration")?;
                prev=k.time;
                valid(in_range(k.value,1e6),"invalid keyframe value")?;
                if t.channel=="rotation" {
                    valid(in_range(k.value,64.) && joints.get(t.target.as_str()).is_none_or(|b|rotation_ok(b,k.value)), "animated joint exceeds rotation limits")?;
                }
                if t.channel=="scale" {
                    valid(k.value.iter().all(|n|(0.01..=100.).contains(n)),"animated scale must be within [0.01,100]")?;
                    if joints.contains_key(o.id.as_str()) {
                        valid(k.value.iter().all(|n|(0.5..=1.5).contains(n)), "joint scale out of range")?;
                    }
                }
            }
        }
    }
    valid(clip_ids.contains(a.active.as_str()),"active animation clip missing")
}

fn touched(v:&Animation, changes:&mut Changes){
    for rig in &v.rigs {
        changes.objects.insert(rig.root.clone());
        for skin in &rig.skins {changes.objects.insert(skin.target.clone());}
    }
    for clip in &v.clips {
        for track in &clip.tracks {changes.objects.insert(track.target.clone());}
    }
}
pub(crate) fn apply(s:&mut Scene,op:&str,args:&Value,changes:&mut Changes)->Result<()> {
    let old=s.metadata.get("animation").map(decode).transpose()?;
    if let Some(v)=&old {touched(v,changes);}
    let a=match op {
        "clear_animation"=>{
            keys(args,"")?;
            valid(old.is_some(),"no animation to clear")?;
            s.metadata.remove("animation");
            return Ok(());
        },
        "set_animation"=>{keys(args,"animation")?;decode(&args["animation"])?},
        "set_animation_clip"=>{
            let mut a=old.ok_or_else(||Error::invalid("create animation first"))?;
            if let Some(v)=args.get("clip") {
                keys(args,"clip")?;
                let clip:Clip=serde_json::from_value(v.clone())?;
                a.active=clip.id.clone();
                if let Some(e)=a.clips.iter_mut().find(|e|e.id==clip.id) {*e=clip;} else {a.clips.push(clip);}
            } else {
                keys(args,"clip_id")?;
                a.active=required(args,"clip_id")?.into();
            }
            a
        },
        "set_animation_key"=>{
            keys(args,"clip_id target channel time value")?;
            let mut a=old.ok_or_else(||Error::invalid("create animation first"))?;
            let c=required(args,"clip_id")?;
            let id=required(args,"target")?;
            let channel=required(args,"channel")?;
            let key=Key{time:args["time"].as_f64().ok_or_else(||Error::invalid("missing numeric key time"))?,
                        value:serde_json::from_value(args["value"].clone())?};
            let track=a.clips.iter_mut().find(|x|x.id==c)
                .and_then(|x|x.tracks.iter_mut().find(|x|x.target==id&&x.channel==channel))
                .ok_or_else(||Error::invalid("animation track not found"))?;
            let i=track.keys.partition_point(|k| k.time<key.time);
            if track.keys.get(i).is_some_and(|k|k.time==key.time){track.keys[i]=key;}else{track.keys.insert(i,key);}
            a
        },
        _=>return Err(Error::invalid("unknown animation edit")),
    };
    touched(&a,changes);
    let v=serde_json::to_value(a)?;
    valid(serde_json::to_vec(&v)?.len()<=MAX_BYTES,"animation exceeds 1.5 MiB budget")?;
    s.metadata.insert("animation".into(),v);
    // Scene::validate checks links, limits and complete topology after all operations.
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Object;
    use std::sync::Arc;
    use serde_json::json;

    fn base()->Scene {
        let mut s=Scene::default();
        let o:Object=serde_json::from_value(json!({"id":"arm","name":"Arm"})).unwrap();
        s.objects.push(Arc::new(o));
        let data=json!({"version":1,"active":"turn","rigs":[],"clips":[{"id":"turn","name":"Turn","duration":2,
            "loop":false,"tracks":[{"target":"arm","channel":"rotation","interpolation":"linear",
            "keys":[{"time":0,"value":[0,0,0]},{"time":2,"value":[0,1,0]}]}]}]});
        s.metadata.insert("animation".into(),data);
        s
    }
    #[test]
    fn clip_edit_and_reject() {
        let mut s=base();
        validate(&s).unwrap();
        let mut change=Changes::default();
        let mut input=json!({"clip_id":"turn","target":"arm","channel":"rotation","time":1,"value":[0,0.4,0]});
        apply(&mut s,"set_animation_key",&input,&mut change).unwrap();
        validate(&s).unwrap();
        assert!(change.objects.contains("arm"));
        input["value"]=json!([0,0.7,0]);
        apply(&mut s,"set_animation_key",&input,&mut change).unwrap();
        assert_eq!(s.metadata["animation"]["clips"][0]["tracks"][0]["keys"].as_array().unwrap().len(),3);
        let mut bad=s.clone();
        bad.objects.clear();
        assert!(validate(&bad).is_err());
        bad=s.clone();
        bad.metadata.get_mut("animation").unwrap()["clips"][0]["tracks"][0]["keys"][0]["time"]=json!(1);
        assert!(validate(&bad).is_err());
        apply(&mut s,"clear_animation",&json!({}),&mut change).unwrap();
        validate(&s).unwrap();
    }
}
