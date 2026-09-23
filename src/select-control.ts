/** Accessible single-select menus. Native selects remain the form/data source. */
const controls=new Map<HTMLSelectElement,{button:HTMLButtonElement;label:string}>();
let closeMenu:(()=>void)|null=null;
const chevron='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m6 8 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
export function refreshSelects(){
  controls.forEach(({button,label},select)=>{
    button.querySelector('.select-value')!.textContent=select.selectedOptions[0]?.textContent??'Choose';
    button.setAttribute('aria-label',`${label}: ${select.selectedOptions[0]?.textContent??'Choose'}`);
    button.disabled=select.disabled;
  });
}
export function enhanceSelects(root:ParentNode=document){
  root.querySelectorAll<HTMLSelectElement>('select').forEach(select=>{
    if(controls.has(select))return;
    const labelNode=select.labels?.[0];const clone=labelNode?.cloneNode(true) as HTMLElement|undefined;clone?.querySelectorAll('select').forEach(el=>el.remove());
    const label=clone?.textContent?.trim()||select.getAttribute('aria-label')||'Choose an option';
    const wrap=document.createElement('span');wrap.className='select-control';select.before(wrap);wrap.append(select);
    select.classList.add('enhanced-native');select.tabIndex=-1;select.setAttribute('aria-hidden','true');
    const button=document.createElement('button');button.type='button';button.className='select-trigger';button.id=select.id+'-trigger';button.setAttribute('aria-haspopup','listbox');button.setAttribute('aria-expanded','false');button.innerHTML=`<span class="select-value"></span>${chevron}`;wrap.append(button);
    controls.set(select,{button,label});select.addEventListener('change',refreshSelects);
    labelNode?.addEventListener('click',e=>{if(e.target===labelNode){e.preventDefault();button.focus();}});
    function open(){
      if(select.disabled)return;closeMenu?.();
      const menu=document.createElement('div');menu.className='select-menu';menu.id=select.id+'-menu';menu.role='listbox';menu.setAttribute('aria-label',label);button.setAttribute('aria-controls',menu.id);button.setAttribute('aria-expanded','true');
      const options=Array.from(select.options).filter(option=>!option.disabled);
      const entries=options.map(option=>{
        const entry=document.createElement('div');entry.role='option';entry.tabIndex=-1;entry.className='select-option';entry.setAttribute('aria-selected',String(option.selected));
        if(option.dataset.pixels){const grid=document.createElement('span');grid.className='select-pattern';grid.setAttribute('aria-hidden','true');for(const value of option.dataset.pixels){const dot=document.createElement('i');dot.classList.toggle('on',value==='1');grid.append(dot);}entry.append(grid);}
        const copy=document.createElement('span');copy.className='select-option-copy';const title=document.createElement('span');title.textContent=option.textContent;copy.append(title);if(option.dataset.description){const description=document.createElement('small');description.textContent=option.dataset.description;copy.append(description);}entry.append(copy);
        const check=document.createElement('span');check.className='select-check';check.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';entry.append(check);
        entry.onclick=()=>{select.value=option.value;select.dispatchEvent(new Event('change',{bubbles:true}));close();button.focus();};menu.append(entry);return entry;
      });
      document.body.append(menu);
      function position(){
        const rect=button.getBoundingClientRect();menu.style.width=`${Math.min(Math.max(rect.width,select.id==='pattern'?260:200),innerWidth-24)}px`;menu.style.left=`${Math.max(12,Math.min(rect.left,innerWidth-menu.offsetWidth-12))}px`;
        const below=innerHeight-rect.bottom-16,above=rect.top-16,needed=Math.min(340,menu.scrollHeight);
        const down=below>=needed||below>=above;menu.style.maxHeight=`${Math.max(60,Math.min(340,down?below:above))}px`;
        menu.style.top=down?`${rect.bottom+6}px`:'auto';menu.style.bottom=down?'auto':`${innerHeight-rect.top+6}px`;
      }
      position();
      let index=Math.max(0,options.findIndex(option=>option.selected));
      function focus(i:number){index=(i+entries.length)%entries.length;entries[index]?.focus({preventScroll:true});entries[index]?.scrollIntoView({block:'nearest'});}
      function outside(e:PointerEvent){if(!menu.contains(e.target as Node)&&!button.contains(e.target as Node))close();}
      function scroll(e:Event){if(!menu.contains(e.target as Node))position();}
      function close(){menu.remove();button.setAttribute('aria-expanded','false');button.removeAttribute('aria-controls');document.removeEventListener('pointerdown',outside);window.removeEventListener('resize',close);window.removeEventListener('scroll',scroll,true);closeMenu=null;}
      closeMenu=close;document.addEventListener('pointerdown',outside);window.addEventListener('resize',close);window.addEventListener('scroll',scroll,true);
      let typed='',typeTimer=0;
      menu.onkeydown=e=>{
        if(['ArrowDown','ArrowUp','Home','End','Enter',' ','Escape'].includes(e.key))e.preventDefault();
        if(e.key==='ArrowDown')focus(index+1);else if(e.key==='ArrowUp')focus(index-1);else if(e.key==='Home')focus(0);else if(e.key==='End')focus(entries.length-1);
        else if(e.key==='Enter'||e.key===' ')entries[index]?.click();else if(e.key==='Escape'){close();button.focus();}else if(e.key==='Tab'){e.preventDefault();close();button.focus();const focusable=Array.from(document.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input:not(:disabled),select:not(.enhanced-native),summary')).filter(el=>el.offsetParent!==null);const i=focusable.indexOf(button);focusable[i+(e.shiftKey?-1:1)]?.focus();}
        else if(e.key.length===1){typed+=e.key.toLowerCase();clearTimeout(typeTimer);typeTimer=window.setTimeout(()=>typed='',600);const found=options.findIndex(option=>option.textContent?.toLowerCase().startsWith(typed));if(found>=0)focus(found);}
      };
      focus(index);
    }
    button.onclick=()=>{if(button.getAttribute('aria-expanded')==='true')closeMenu?.();else open();};
    button.onkeydown=e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();open();}};
  });
  refreshSelects();
  window.addEventListener('hashchange',()=>closeMenu?.());
}
