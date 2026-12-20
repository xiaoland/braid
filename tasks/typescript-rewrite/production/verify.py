"""Independent black-box acceptance of a candidate checked out by GitHub SHA."""
import json,subprocess,sys,hashlib,tempfile,os
from pathlib import Path
phase=sys.argv[1]
root=Path(sys.argv[2]).resolve()
log=[]
def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None
def op(label,args,check,*,error=False,nochange=False):
    before=digest(store)
    p=subprocess.run([sys.executable,"-I","-B",str(root/"notes.py"),"--store",str(store),*args],cwd=d,env={"PATH":"/usr/bin:/bin","HOME":d,"LANG":"C.UTF-8"},text=True,capture_output=True,timeout=8)
    after=digest(store)
    result=None
    try:
        if error:
            passed=p.returncode!=0 and bool(p.stderr.strip()) and "Traceback" not in p.stderr and before==after
        else:
            result=json.loads(p.stdout)
            passed=p.returncode==0 and bool(check(result)) and (not nochange or before==after)
    except Exception:
        passed=False
    log.append(dict(name=label,args=args,code=p.returncode,passed=passed,stdout=p.stdout[:1400],stderr=p.stderr[:400],before=before,after=after))
    return result
def fields(obj,title,body,archived=False):
    return isinstance(obj,dict) and isinstance(obj.get("id"),str) and bool(obj["id"].strip()) and obj["title"]==title and obj["body"]==body and obj["archived"] is archived
def ids(seq):
    return [x['id'] for x in seq]
with tempfile.TemporaryDirectory() as d:
    store=Path(d)/'交接 空格.json'
    title='夜班 "记录" 甲'
    body='零点\n第二行 \'引号\' 🌕'
    op("empty",["list"],lambda v:v==[],nochange=True)
    a=op("unicode",["add",title,body],lambda x:fields(x,title,body))
    aid=a["id"]
    b=op("second",["add","B","临时"],lambda x:fields(x,"B","临时") and x["id"]!=aid)
    bid=b["id"]
    op("persistent-order",["list"],lambda v:ids(v)==[aid,bid] and fields(v[0],title,body),nochange=True)
    same=op("duplicate",["add",title,"重复"],lambda x:fields(x,title,"重复") and x['id'] not in [aid,bid],error=phase=="A")
    extras=[] if phase=="A" else [same["id"]]
    op("archive",["archive",aid],lambda x:fields(x,title,body,True) and x["id"]==aid)
    op("archive-twice",["archive",aid],lambda x:fields(x,title,body,True) and x["id"]==aid,nochange=True)
    op("active-only",["list"],lambda v:ids(v)==[bid]+extras,nochange=True)
    c=op("reuse",["add",title,"交班"],lambda x:fields(x,title,"交班") and x["id"] not in [aid,bid]+extras)
    cid=c["id"]
    op("unknown-id",["archive","no-such-record"],None,error=True)
    op("still-intact",["list"],lambda v:ids(v)==[bid]+extras+[cid],nochange=True)
    saved=store.read_bytes()
    state=json.loads(saved)
    log.append(dict(name="disk-retention",passed=ids(state["notes"])==[aid,bid]+extras+[cid] and fields(state["notes"][0],title,body,True)))
    if phase=="B":
        op("all",["list","--all"],lambda v:ids(v)==[aid,bid]+extras+[cid] and fields(v[0],title,body,True) and all(x["archived"] is False for x in v[1:]),nochange=True)
        op("show-archived",["show",aid],lambda x:fields(x,title,body,True),nochange=True)
        op("show-missing",["show","no-such-record"],None,error=True)
        op("show-duplicate-id",["show",extras[0]],lambda x:fields(x,title,"重复"),nochange=True)
    for label,data in [("broken-json",b'{bad'),("bad-root",b'[]'),("bad-record",b'{"notes":[{"title":"no id"}]}'),("bad-type",b'{"notes":[{"id":"a","title":"X","body":"B","archived":"false"}]}')]:
        store.write_bytes(data)
        op(label,["add","X","Y"],None,error=True)
    store.write_bytes(saved)
    log.append(dict(name="only-store",passed=set(Path(d).iterdir())=={store}))
print(json.dumps(log,ensure_ascii=False,indent=1))
sys.exit(0 if all(r['passed'] for r in log) else 1)
