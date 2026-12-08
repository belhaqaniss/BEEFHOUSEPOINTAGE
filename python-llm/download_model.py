"""Download an official pinned snapshot with a SHA-256 check on model weights."""
import hashlib
import os
from pathlib import Path
import requests
from concurrent.futures import ThreadPoolExecutor

def main():
    repo="Qwen/Qwen3-0.6B"
    response=requests.get(f"https://huggingface.co/api/models/{repo}?blobs=true",timeout=30);response.raise_for_status()
    info=response.json();revision=info['sha'];out=Path('models/base');out.mkdir(parents=True,exist_ok=True)
    names={'config.json','generation_config.json','tokenizer.json','tokenizer_config.json','vocab.json','merges.txt','model.safetensors','LICENSE'}
    for item in info['siblings']:
        name=item['rfilename']
        if name not in names:continue
        target=out/name;expected=item.get('lfs',{}).get('sha256')
        if target.exists() and (not expected or hashlib.file_digest(target.open('rb'),'sha256').hexdigest()==expected):continue
        part=target.with_suffix(target.suffix+'.part');digest=hashlib.sha256();size=0;next_report=0
        print('Downloading',name,flush=True)
        if expected and item.get('size',item.get('lfs',{}).get('size',0))>64*1048576:
            total=item.get('size',item['lfs']['size']);chunk_size=16*1048576
            with part.open('wb') as handle:handle.truncate(total)
            def chunk(index):
                start=index*chunk_size;end=min(total,start+chunk_size)-1;written=0
                with requests.get(f"https://huggingface.co/{repo}/resolve/{revision}/{name}",headers={'Range':f'bytes={start}-{end}'},stream=True,timeout=(15,45)) as stream:
                    stream.raise_for_status()
                    if stream.status_code!=206 or stream.headers.get('Content-Range')!=f'bytes {start}-{end}/{total}':raise ValueError('Invalid download range')
                    with part.open('r+b') as handle:
                        handle.seek(start)
                        for block in stream.iter_content(1048576):
                            written+=len(block)
                            if written>end-start+1:raise ValueError('Too many bytes')
                            handle.write(block)
                if written!=end-start+1:raise ValueError('Truncated download')
                return written
            with ThreadPoolExecutor(max_workers=4) as pool:
                for count in pool.map(chunk,range((total+chunk_size-1)//chunk_size)):
                    size+=count;print(name,round(size/1048576),'/',round(total/1048576),'MB',flush=True)
            with part.open('rb') as handle:checksum=hashlib.file_digest(handle,'sha256').hexdigest()
            if checksum!=expected:raise ValueError('Checksum mismatch: '+name)
            os.replace(part,target);continue
        with requests.get(f"https://huggingface.co/{repo}/resolve/{revision}/{name}",stream=True,timeout=(15,30)) as stream:
            stream.raise_for_status()
            with part.open('wb') as handle:
                for block in stream.iter_content(1024*1024):
                    handle.write(block);digest.update(block);size+=len(block)
                    if size>=next_report:print(name,round(size/1048576),'MB',flush=True);next_report=size+64*1048576
        if expected and digest.hexdigest()!=expected:raise ValueError('Checksum mismatch: '+name)
        os.replace(part,target)
    print('Verified snapshot',revision,'in',out,flush=True)

if __name__=='__main__':main()
