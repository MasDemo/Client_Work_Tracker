import React from "react";
import ReactDOM from "react-dom/client";
import "./style.css";
import { supabase, cloudStore } from "./cloud.js";
const {useState,useEffect,useRef}=React;
const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const parse=s=>{const[y,m,d]=s.split("-").map(Number);return new Date(y,m-1,d)};
const addDays=(s,n)=>{const d=parse(s);d.setDate(d.getDate()+n);return iso(d)};
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const MAX=7;
const SERVICES=["Meta Ads","Google Ads","Social Media"];
const GROUPS={
  "Basic work":{"Client message reply":1,"Follow-up update":1,"Overview change / revision":2,"Report":2,"Issue solved":3,"Content / Creative / Posting":3,"Strategy overview sheet":4,"Optimization & scaling":4,"Campaign design & launch":5},
  "Critical work":{"Tracking setup (Pixel / Conversion)":8,"Client convinced / handled":8},
  "Bonus":{"Meeting handled":10}};
const TYPES=Object.assign({},...Object.values(GROUPS));
// Names used by earlier versions, so old updates get the new points.
const OLD={"Campaign setup & launch":"Campaign design & launch","Pixel / Tracking setup":"Tracking setup (Pixel / Conversion)","Research & audience":"Content / Creative / Posting","Meeting":"Meeting handled","Follow-up / Client update":"Follow-up update"};
const typeOf=u=>OLD[u.type]||u.type||"";
const pts=u=>TYPES[typeOf(u)]||1;
const REPLY="Client message reply";
// A person earns reply points once per client per day: returns the ids of the extra replies, which score 0.
function extraReplies(list){
  const seen=new Set(),extra=new Set();
  [...list].sort((a,b)=>a.created-b.created).forEach(u=>{if(typeOf(u)!==REPLY)return;
    const k=u.clientId+"|"+u.date+"|"+u.by;seen.has(k)?extra.add(u.id):seen.add(k)});
  return extra;
}
const money=c=>"$"+(c/100).toLocaleString("en-US",{maximumFractionDigits:2});
const monthStart=s=>s.slice(0,8)+"01";
const addMonths=(s,n)=>{const d=parse(monthStart(s));d.setMonth(d.getMonth()+n);return iso(d)};
const dayDiff=(a,b)=>Math.round((parse(b)-parse(a))/864e5);
// Split the order value (in cents) by each person's work points; leftovers go to the largest remainders so the parts add up exactly.
function split(value,list){
  const extra=extraReplies(list),p={};list.forEach(u=>p[u.by]=(p[u.by]||0)+(extra.has(u.id)?0:pts(u)));
  const total=Object.values(p).reduce((a,b)=>a+b,0),cents=Math.round((value||0)*100);
  if(!total||!cents)return[];
  const unit=cents%100?1:100;
  const rows=Object.entries(p).map(([name,n])=>{const x=cents*n/total/unit;return{name,points:n,units:Math.floor(x),rest:x%1}});
  let left=cents/unit-rows.reduce((a,r)=>a+r.units,0);
  [...rows].sort((a,b)=>b.rest-a.rest).forEach(r=>{if(left>0){r.units++;left--}});
  return rows.map(r=>({name:r.name,points:r.points,cents:r.units*unit})).sort((a,b)=>b.cents-a.cents);
}

function localStore(){
  const KEY="client-work-tracker";let mem={clients:{},updates:{}};const subs=new Set();
  try{mem=JSON.parse(localStorage.getItem(KEY))||mem}catch(e){}
  const rows=c=>Object.entries(mem[c]).map(([id,v])=>({...v,id}));
  const emit=()=>subs.forEach(f=>f());
  const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(mem))}catch(e){}emit()};
  const sub=f=>{subs.add(f);f();return()=>subs.delete(f)};
  return {shared:false,
    clients:cb=>sub(()=>cb(rows("clients"))),
    updates:cb=>sub(()=>cb(rows("updates"))),
    set:async(c,id,v)=>{mem[c][id]=v;save()},
    remove:async(c,id)=>{delete mem[c][id];save()},
    removeClient:async id=>{rows("updates").filter(u=>u.clientId===id).forEach(u=>delete mem.updates[u.id]);delete mem.clients[id];save()}};
}
function dbStore(db){
  const map=s=>s.docs.map(d=>({...d.data(),id:d.id}));
  return {shared:true,
    clients:(cb,err)=>db.collection("clients").limit(1000).onSnapshot(s=>cb(map(s)),err),
    updates:(cb,err)=>db.collection("updates").orderBy("date","desc").limit(1000).onSnapshot(s=>cb(map(s)),err),
    set:(c,id,v)=>db.doc(c+"/"+id).set(v),
    remove:(c,id)=>db.doc(c+"/"+id).delete(),
    removeClient:async id=>{const s=await db.collection("updates").where("clientId","==",id).get();
      for(const d of s.docs) await db.doc("updates/"+d.id).delete();
      await db.doc("clients/"+id).delete()}};
}

const short=d=>parse(d).toLocaleDateString("en-GB",{day:"2-digit",month:"short"});
// Project timeline: deadline = start date + planned days + every extension.
function plan(c,today){
  const delivered=c.delivered||(c.done?today:"");
  const extra=(c.ext||[]).reduce((a,e)=>a+e.days,0),total=(c.days||15)+extra;
  if(!c.start)return{delivered,total,extra};
  const due=addDays(c.start,total);
  return{delivered,total,extra,due,left:dayDiff(today,due),used:Math.min(total,Math.max(0,dayDiff(c.start,today)))};
}
function Timeline({client,editable,onChange}){
  const[more,setMore]=useState(null);
  const today=iso(new Date()),t=plan(client,today);
  const status=t.delivered?`✓ Delivered ${short(t.delivered)}`:!t.due?"Set a start date in Edit":client.start>today?`Starts ${short(client.start)}`
    :t.left>0?`${t.left} ${t.left>1?"days":"day"} left`:t.left===0?"Due today":`Late by ${-t.left} ${t.left<-1?"days":"day"}`;
  const tone=t.delivered?"ok":t.due&&t.left<0?"over":t.due&&t.left<=2?"soon":"";
  const extend=e=>{e.preventDefault();const n=Math.round(+more);if(n>0){onChange({ext:[...(client.ext||[]),{days:n,on:today}]});setMore(null)}};
  return <span className={"time "+tone}>
    <strong className="status">{status}</strong>
    {client.ordered&&<span>Order: {short(client.ordered)}</span>}
    {t.due&&<span>Start: {short(client.start)} → Due: {short(t.due)}</span>}
    <span>{t.total} days{t.extra?` (${t.total-t.extra} + ${t.extra} extended)`:""}</span>
    {t.due&&<span className="bar"><i style={{width:(t.delivered?100:t.used/t.total*100)+"%"}}/></span>}
    {editable&&(more!==null?<form className="extend" onSubmit={extend}>
        <input type="number" min="1" max="365" aria-label="Extra days" autoFocus value={more} onChange={e=>setMore(e.target.value)}/>
        <button className="primary">Add days</button><button type="button" onClick={()=>setMore(null)}>Cancel</button></form>
      :<span className="quick">
        {t.delivered?<button className="link" onClick={()=>onChange({delivered:"",done:false})}>Undo delivery</button>
          :<React.Fragment><button onClick={()=>onChange({delivered:today,done:true})}>Mark delivered</button><button onClick={()=>setMore("5")}>Extend</button></React.Fragment>}
      </span>)}
  </span>;
}

function ClientForm({client,onSave,onDelete,onClose}){
  const[name,setName]=useState(client.name||"");
  const[orderId,setOrder]=useState(client.orderId||"");
  const[a,setA]=useState(()=>Array.from({length:MAX},(_,i)=>(client.assignees||[])[i]||""));
  const[confirm,setConfirm]=useState(false);
  const[value,setValue]=useState(client.value||"");
  const[service,setService]=useState(client.service||SERVICES[0]);
  const[ordered,setOrdered]=useState(client.id?client.ordered||"":iso(new Date()));
  const[start,setStart]=useState(client.id?client.start||"":iso(new Date()));
  const[len,setLen]=useState(client.days||15);
  const[ext,setExt]=useState(client.ext||[]);
  const[delivered,setDelivered]=useState(client.delivered||(client.done?iso(new Date()):""));
  const submit=e=>{e.preventDefault();if(!name.trim())return;
    onSave({name:name.trim(),orderId:orderId.trim(),assignees:[...new Set(a.map(x=>x.trim()).filter(Boolean))],created:client.created||Date.now(),value:Math.max(0,+value||0),service,ordered,start,days:Math.max(1,Math.round(+len)||15),ext,delivered,done:!!delivered})};
  return <div className="veil" onMouseDown={e=>e.target===e.currentTarget&&onClose()}>
    <form className="modal" onSubmit={submit}>
      <h2>{client.id?"Edit client":"New client"}</h2>
      <label>Client name<input id="cname" autoFocus required value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>Order ID<input id="corder" value={orderId} onChange={e=>setOrder(e.target.value)}/></label>
      <label>Order value (USD)<input id="cvalue" type="number" min="0" step="0.01" placeholder="200" value={value} onChange={e=>setValue(e.target.value)}/></label>
      <label>Service<select id="cservice" value={service} onChange={e=>setService(e.target.value)}>{SERVICES.map(x=><option key={x}>{x}</option>)}</select></label>
      <label>Order date<input id="cordered" type="date" value={ordered} onChange={e=>setOrdered(e.target.value)}/></label>
      <label>Work start date<input id="cstart" type="date" value={start} onChange={e=>setStart(e.target.value)}/></label>
      <label>Project length (days)<input id="cdays" type="number" min="1" value={len} onChange={e=>setLen(e.target.value)}/></label>
      {ext.map((x,i)=><div className="actions" key={i}><span className="grow">Extended {x.days} days on {short(x.on)}</span>
        <button type="button" className="link" onClick={()=>setExt(ext.filter((_,j)=>j!==i))}>Remove</button></div>)}
      <label>Delivered date (leave empty until delivered)<input id="cdelivered" type="date" value={delivered} onChange={e=>setDelivered(e.target.value)}/></label>
      <fieldset><legend>Assignees (up to {MAX})</legend>
        {a.map((v,i)=><input id={"as"+i} key={i} placeholder={"Assignee "+(i+1)} value={v} onChange={e=>setA(a.map((x,j)=>j===i?e.target.value:x))}/>)}
      </fieldset>
      <div className="actions">
        {client.id&&(confirm?<button type="button" className="danger" onClick={onDelete}>Yes, delete client and all updates</button>
          :<button type="button" className="link" onClick={()=>setConfirm(true)}>Delete client</button>)}
        <span className="grow"/>
        <button type="button" onClick={onClose}>Cancel</button><button className="primary">Save client</button>
      </div>
    </form></div>;
}

function Cell({client,date,items,onSave,onRemove,editable,needs,marks}){
  const[edit,setEdit]=useState(null);
  const names=client.assignees||[];
  const extra=extraReplies(items);
  const start=u=>setEdit(u?{...u,type:typeOf(u)}:{id:uid(),text:"",by:names.length===1?names[0]:"",type:"",isNew:true});
  const submit=e=>{e.preventDefault();if(!edit.text.trim()||!edit.by||!edit.type)return;
    onSave(edit.id,{clientId:client.id,date,text:edit.text.trim(),by:edit.by,type:edit.type,created:edit.created||Date.now()});setEdit(null)};
  const options=edit&&edit.by&&!names.includes(edit.by)?[...names,edit.by]:names;
  return <td className={date===iso(new Date())?"now":""}>
    {marks.map(m=><span key={m} className={"mark"+(m[0]==="✓"?" ok":m[0]==="⚑"?" due":"")}>{m}</span>)}
    {items.map(u=>edit&&edit.id===u.id?null:
      <button key={u.id} className="entry" disabled={!editable} onClick={()=>start(u)}>
        <span>{u.text}</span>{u.type&&<small>{GROUPS["Bonus"][typeOf(u)]?"★ ":""}{typeOf(u)} · +{extra.has(u.id)?0:pts(u)}</small>}<b style={{"--h":hue(u.by)}}>{u.by}</b></button>)}
    {edit?<form className="editor" onSubmit={submit}>
        <textarea aria-label="Work update" autoFocus rows="3" placeholder="What was done?" value={edit.text} onChange={e=>setEdit({...edit,text:e.target.value})}/>
        <select aria-label="Work type" required value={edit.type||""} onChange={e=>setEdit({...edit,type:e.target.value})}>
          <option value="">Work type…</option>{Object.entries(GROUPS).map(([g,t])=><optgroup key={g} label={g}>{Object.entries(t).map(([n,p])=><option key={n} value={n}>{n} (+{p})</option>)}</optgroup>)}</select>
        {names.length?<select aria-label="Done by" required value={edit.by} onChange={e=>setEdit({...edit,by:e.target.value})}>
          <option value="">Done by…</option>{options.map(n=><option key={n}>{n}</option>)}</select>
          :<small>Add assignees to this client first.</small>}
        {edit.type&&<small className="added">+{TYPES[edit.type]} points will be added{GROUPS.Bonus[edit.type]?" (bonus)":""}{edit.type===REPLY?" (once per person per day)":""}</small>}
        <div className="actions"><button className="primary" disabled={!edit.text.trim()||!edit.by||!edit.type}>Save</button>
          <button type="button" onClick={()=>setEdit(null)}>Cancel</button>
          {!edit.isNew&&<button type="button" className="link" onClick={()=>{onRemove(edit.id);setEdit(null)}}>Delete</button>}</div>
      </form>
      :editable&&<button className={"add"+(needs?" needs":"")} onClick={()=>start()}>{needs?"⚠ Update needed":"+ Add update"}</button>}
  </td>;
}
const hue=s=>[...String(s)].reduce((h,c)=>(h*31+c.charCodeAt(0))%360,7);

const savedHere=()=>{try{const m=JSON.parse(localStorage.getItem("client-work-tracker"));return m&&Object.keys(m.clients||{}).length?m:null}catch(e){return null}};

function Login(){
  const[email,setEmail]=useState("");const[password,setPassword]=useState("");
  const[error,setError]=useState("");const[busy,setBusy]=useState(false);
  const submit=async e=>{e.preventDefault();setBusy(true);setError("");
    const{error}=await supabase.auth.signInWithPassword({email:email.trim(),password});
    if(error){setError(error.message);setBusy(false)}};
  return <main className="login"><form className="modal" onSubmit={submit}>
    <h1>Client Work Tracker</h1>
    <label>E-mail<input id="email" type="email" required autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)}/></label>
    <label>Password<input id="password" type="password" required autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
    {error&&<p className="note bad" role="alert">{error}</p>}
    <button className="primary" disabled={busy}>{busy?"Signing in…":"Sign in"}</button>
  </form></main>;
}

function Root(){
  const[session,setSession]=useState(undefined);
  const[member,setMember]=useState(null);
  useEffect(()=>{if(!supabase)return;
    supabase.auth.getSession().then(({data})=>setSession(data.session));
    const{data}=supabase.auth.onAuthStateChange((_,s)=>setSession(s));
    return()=>data.subscription.unsubscribe()},[]);
  const id=session&&session.user.id;
  useEffect(()=>{setMember(null);if(id)supabase.rpc("is_member").then(({data,error})=>setMember(error?"error":!!data))},[id]);
  const store=React.useMemo(()=>id?cloudStore():null,[id]);
  if(!supabase)return <App/>;
  if(session===undefined)return <p className="empty">Loading…</p>;
  if(!session)return <Login/>;
  const out=()=>supabase.auth.signOut();
  if(member!==true)return <main className="login"><div className="modal">
    <p>{member===null?"Checking access…":member==="error"?"The database is not ready. Run supabase.sql in Supabase, then reload.":`${session.user.email} is not on the team list.`}</p>
    <button onClick={out}>Sign out</button></div></main>;
  return <App cloud={store} email={session.user.email} signOut={out}/>;
}

function App({cloud,email,signOut}){
  const[local,setLocal]=useState(()=>cloud?savedHere():null);
  const[store,setStore]=useState(null);
  const[clients,setClients]=useState(null);
  const[updates,setUpdates]=useState(null);
  const[anchor,setAnchor]=useState(()=>iso(new Date()));
  const[view,setView]=useState(()=>window.innerWidth<700?"2":"month");
  const[,tick]=useState(0);
  useEffect(()=>{const t=setInterval(()=>tick(n=>n+1),60000);return()=>clearInterval(t)},[]);
  const box=useRef(null);
  const[form,setForm]=useState(null);
  const[q,setQ]=useState("");
  const[error,setError]=useState("");
  const[canWrite,setCanWrite]=useState(true);
  const today=iso(new Date());
  useEffect(()=>{if(cloud){setStore(cloud);return}(async()=>{
    let db=null,user=null;
    try{if(window.claude&&window.claude.use){db=await window.claude.use("db");user=await window.claude.use("user")}}catch(e){}
    if(user){try{if(await user.can("data.write")===false)setCanWrite(false)}catch(e){}}
    setStore(db?dbStore(db):localStore());
  })()},[]);
  const fail=()=>setError("Could not reach the saved data. Check your connection and access, then reload.");
  useEffect(()=>{if(store)return store.clients(setClients,fail)},[store]);
    useEffect(()=>{if(store)return store.updates(setUpdates,fail)},[store]);
  const run=p=>p.then(()=>setError(""),()=>setError("That change was not saved. You may not have edit access."));
  const month=view==="month";
  const from=month?monthStart(anchor):addDays(anchor,-1);
  const days=month?dayDiff(from,addMonths(anchor,1)):+view;
  const dates=Array.from({length:days},(_,i)=>addDays(from,i));
  const move=n=>setAnchor(month?addMonths(anchor,n):addDays(anchor,n*days));
  const all=updates||[];
  const of=id=>all.filter(u=>u.clientId===id);
  // Warning text for an active client: no update at all yet, or the last one is 2 or more days old.
  const idle=c=>{if(!updates||plan(c,today).delivered||c.start>today)return "";
    const last=of(c.id).map(u=>u.date).filter(d=>d<=today).sort().pop();
    if(!last)return "No update yet. Send one now.";
    const n=dayDiff(last,today);return n>=2?`No update for ${n} days. Send one now.`:""};
  const late=(clients||[]).filter(c=>idle(c));
  const team={};(clients||[]).forEach(c=>split(c.value,of(c.id)).forEach(r=>team[r.name]=(team[r.name]||0)+r.cents));
  const list=(clients||[]).filter(c=>(c.name+" "+c.orderId+" "+(c.assignees||[]).join(" ")).toLowerCase().includes(q.toLowerCase()))
    .sort((a,b)=>a.created-b.created);
  const ready=list.length>0;
  useEffect(()=>{const el=box.current;if(!el)return;
    const th=el.querySelector("thead th.today"),who=el.querySelector("thead th.who");
    setTimeout(()=>{if(th)el.scrollLeft+=th.getBoundingClientRect().left-who.getBoundingClientRect().right;else el.scrollLeft=0},150)},[from,days,ready,!!updates]);
  return <main>
    <header>
      <h1>Client Work Tracker</h1>
      <input id="search" type="search" aria-label="Search" placeholder="Search client, order ID, name" value={q} onChange={e=>setQ(e.target.value)}/>
      <div className="nav">
        <button aria-label="Earlier" onClick={()=>move(-1)}>‹</button>
        {month?<select id="month" aria-label="Month" value={from} onChange={e=>setAnchor(e.target.value)}>
            {Array.from({length:37},(_,i)=>addMonths(anchor,i-18)).map(m=><option key={m} value={m}>{parse(m).toLocaleDateString("en-US",{month:"long",year:"numeric"})}</option>)}</select>
          :<input id="from" type="date" aria-label="Date" value={anchor} onChange={e=>e.target.value&&setAnchor(e.target.value)}/>}
        <button aria-label="Later" onClick={()=>move(1)}>›</button>
        <button onClick={()=>setAnchor(today)}>Today</button>
        <select id="view" aria-label="View" value={view} onChange={e=>setView(e.target.value)}>
          <option value="month">Full month</option>{[2,7,14,30].map(n=><option key={n} value={n}>{n} days</option>)}</select>
      </div>
      {canWrite&&<button className="primary" disabled={!store} onClick={()=>setForm({})}>+ New client</button>}
      {signOut&&<button title={email} onClick={signOut}>Sign out</button>}
    </header>
    {store&&!store.shared&&<p className="note">Data is saved only in this browser.</p>}
    {error&&<p className="note bad" role="alert">{error}</p>}
    {local&&store&&<p className="note">This browser has {Object.keys(local.clients).length} client(s) saved from before login. <button onClick={()=>store.importLocal(local).then(()=>{try{localStorage.removeItem("client-work-tracker")}catch(e){}setLocal(null)},()=>setError("Upload failed. Try again."))}>Upload to my account</button></p>}
    {late.length>0&&<p className="alert" role="status"><strong>⚠ {late.length} {late.length>1?"clients need":"client needs"} an update:</strong> {late.map(c=>c.name).join(", ")}</p>}
    {Object.keys(team).length>0&&<details className="team"><summary>Team estimated value (all orders)</summary>
      <ul>{Object.entries(team).sort((a,b)=>b[1]-a[1]).map(([n,v])=><li key={n}><span>{n}</span><strong>{money(v)}</strong></li>)}</ul></details>}
        {clients===null?<p className="empty">Loading…</p>:list.length===0?<p className="empty">{q?"No client matches your search.":"No clients yet. Press “New client” to add the name, order ID and assignees."}</p>:
    <div className="scroll" ref={box}><table>
      <thead><tr><th className="who">Client / Order / Assignees</th>
        {dates.map(d=><th key={d} className={d===today?"today":""}>{parse(d).toLocaleDateString("en-GB",{weekday:"short",day:"2-digit",month:"short"})}</th>)}</tr></thead>
      <tbody>{list.map(c=><tr key={c.id} className={plan(c,today).delivered?"delivered":idle(c)?"overdue":""}>
        <th className={"who"+(plan(c,today).delivered?" ok":idle(c)?" late":"")} scope="row">
          <strong>{c.name}</strong><span className="order">{c.orderId||"No order ID"}</span>
          {idle(c)&&<span className="warn">⚠ {idle(c)}</span>}
          <Timeline client={c} editable={canWrite} onChange={v=>{const{id,...rest}=c;run(store.set("clients",id,{...rest,...v}))}}/>
          <span className="chips">{(c.assignees||[]).map(n=><b key={n} style={{"--h":hue(n)}}>{n}</b>)}</span>
          {c.value>0&&<span className="value"><span><span>{c.service}</span><strong>{money(Math.round(c.value*100))}</strong></span>
            {split(c.value,of(c.id)).map(r=><span key={r.name}><span>{r.name} ({r.points} pt)</span><span>{money(r.cents)}</span></span>)}</span>}
          {canWrite&&<button className="link" onClick={()=>setForm(c)}>Edit</button>}
        </th>
        {dates.map(d=><Cell key={c.id+d} client={c} date={d} editable={canWrite} needs={d===today&&!!idle(c)} marks={[d===c.ordered&&"Order received",d===c.start&&"▶ Work started",d===plan(c,today).due&&"⚑ Deadline",d===plan(c,today).delivered&&"✓ Delivered"].filter(Boolean)}
          items={all.filter(u=>u.clientId===c.id&&u.date===d).sort((a,b)=>a.created-b.created)}
          onSave={(id,v)=>run(store.set("updates",id,v))} onRemove={id=>run(store.remove("updates",id))}/>)}
      </tr>)}</tbody>
    </table></div>}
    {form&&<ClientForm client={form} onClose={()=>setForm(null)}
      onSave={v=>{run(store.set("clients",form.id||uid(),v));setForm(null)}}
      onDelete={()=>{run(store.removeClient(form.id));setForm(null)}}/>}
  </main>;
}
ReactDOM.createRoot(document.getElementById("root")).render(<Root/>);
