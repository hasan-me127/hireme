"""Offline Chromium integration tests for the built renderer and synthetic IPC responses."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
dist=Path(__file__).resolve().parents[1] / "dist"
with sync_playwright() as p:
    b=p.chromium.launch()
    try:
        page=b.new_page(viewport={'width':1180,'height':800}, service_workers='block')
        page.set_default_timeout(2500)
        errors=[]
        page.on('pageerror',lambda err: errors.append(str(err)))
        def local(route):
            url=route.request.url.split('?')[0]
            if url.startswith('https://fixture.invalid/'):
                f=(dist/url.split('/',3)[3]).resolve()
                if f.is_relative_to(dist) and f.is_file():
                    return route.fulfill(path=f)
            errors.append(url)
            route.abort()
        page.route('**/*',local)
        page.add_init_script("""
        const mode=location.hash.slice(1)
        const job={id:'a',title:'Data Engineer',company:'Example Labs',location:'Dhaka',remote:false,description:'',fit:9,source:'Sample'}
        const profile={name:'Sample',skills:[],gaps:[],strengths:[],work_preference:'Any',location_preference:[],target_role:'Engineer',readiness_score:7,experience_years:2}
        const picks=mode==='ids'?['শিক্ষক','প্রকৌশলী'].map(title=>({...job,title})):[{...job,location:'Dhaka (Remote)'}]
        const data={profile,jobs:[job],status:mode==='hired'?'hired':'searching',
          roadmap:{quick_wins:['First'],portfolio_projects:[],gap_analysis:[],week_1_2:{tasks:['Second'],resources:[]}},done:['quick:0'],
          linkedin:['ids','remote','guide','replace'].includes(mode)?{education:'',tips:[],skills:[],experience:[],missing:[],applications:[],
            profileSteps:['guide','replace'].includes(mode)?[{part:'About',do:'Introduce yourself',done:false}]:[],jobPicks:picks}:null}
        if(['clipboard','reading'].includes(mode))data.letters=['First','Second'].map(title=>({jobId:title,title,company:'Sample',text:title}))
        if(mode==='workspace')data.jobs=[{...job,fit:5,why:'A possible fit'}, {...job,id:'b',title:'Remote Analyst',fit:9,remote:true}]
        if(mode==='earlyScores'){
          profile.experience_years=0
          profile.readiness_score=3
          data.jobs=[8,7,null].map((fit,i)=>({...job,id:String(i),fit}))
        }
        window.copies=[]
        window.reads=0
        window.stops=0
        let checks=0, signouts=0, folders=0
        window.events=[]
        window.calls=[]
        window.fail=mode==='storage'
        window.offset=0
        const now=Date.now
        Date.now=()=>now()+offset
        const intervals=new Set(), interval=setInterval, clear=clearInterval
        window.setInterval=(fn,ms)=>ms===60000?(intervals.add(fn),fn):interval(fn,ms)
        window.clearInterval=id=>intervals.delete(id)||clear(id)
        window.tick=()=>intervals.forEach(fn=>fn())
        const delay=value=>new Promise(resolve=>window.finish=()=>resolve(value))
        const ok=object=>({ok:true,text:JSON.stringify(object)})
        window.api={
          load:async()=>{
            if(fail) throw Error('unreadable')
            return {aiReady:true,autoSearch:['quota','transient','mixed','auto','switchKey'].includes(mode),remind:['guide','period'].includes(mode),
              sounds:false,ownKey:mode==='key',session:['first','key','firstQuota'].includes(mode)?null:mode==='restart'?JSON.parse(sessionStorage.getItem('saved')):data}
          },
          cancelSearch:async()=>{stops++},
          connect:async()=>({ok:true}),
          saveSession:async s=>{
            if(fail) throw Error('disk')
            latestSave(s)
            return true
          },
          setSettings:async patch=>{if(fail)return false;window.options=patch;return true},
          resetSession:async()=>{events.push('reset');if(mode==='resetFailed') throw Error('disk');return true},
          onReminderOpen:fn=>{window.openTask=fn;return ()=>delete window.openTask},
          remind:async(day,note)=>{window.note=note;return true},
          phoneState:async()=>({step:'ready',name:'Sample',device:'token'}),
          phoneCancel:async()=>{window.cancelled=true},
          phoneRead:async token=>{
            reads++
            window.token=token
            const result={ok:true,pages:{profile:['Example'],applied:[],archived:['ArchiveMarker'],picks:[]}}
            return ['phone','first'].includes(mode)?delay(result):result
          },
          onPhoneProgress:()=>()=>{},onLinkedinProgress:()=>()=>{},linkedinSignedIn:async()=>{
            if(mode!=='settings')return false
            if(!checks++)throw Error('check failed')
            return true
          },
          linkedinSignOut:async()=>{if(!signouts++)throw Error('busy');return true},
          openLetters:async()=>folders++?'':'permission denied',
          copyText:async text=>{copies.push(text);return copies.length===1?delay(true):copies.length>2},
          linkedinCancel:async()=>{},linkedinStopCopy:async()=>{},
          saveLetter:async()=>{events.push('file');return 'sample.txt'},
          searchBoards:async()=>{
            events.push('boards')
            if(mode==='mixed')return {ok:true,jobs:Array.from({length:26},(_,i)=>({...job,id:String(i),title:'Role '+i}))}
            if(mode==='refresh')return {ok:false,jobs:[]}
            const result={ok:true,partial:mode==='partial',jobs:mode==='ids'?[]:[{...job,remote:true}]}
            return ['boards','auto'].includes(mode)?delay(result):result
          },
          chat:async opts=>{
            calls.push(opts.user)
            if(mode==='blank')return {ok:true,text:'   '}
            if(mode==='analysis'&&calls.length===1)return {ok:false,message:'temporary'}
            if(mode==='key')return {ok:false,message:'Unlock your system keychain'}
            if(opts.system.includes('page text'))return ok({name:'New',current_role:'Developer',profile_steps:[{part:'About',done:true}]})
            if(mode==='switchKey'&&calls.length===1&&opts.ranking)return delay({ok:false,message:'AI limit',retryAt:Date.now()+3600000})
            if(mode==='firstQuota')return opts.ranking?{ok:false,message:'AI limit',retryAt:Date.now()+3600000}:ok({name:'New',target_role:'Developer',readiness_score:5})
            if(mode==='failedProfile')return {ok:false,message:'unavailable'}
            if(mode==='profile')return delay(ok({name:'New',target_role:'Developer'}))
            if(['hired','refresh','busy'].includes(mode)&&!opts.system.includes('matching'))return ok({name:'New',target_role:'Developer'})
            if(mode==='plan')return ok({})
            if(mode==='latePlan'||mode==='replace'){
              const period={tasks:['New task']}
              return delay(ok({summary:'New plan',quick_wins:['New win'],week_1_2:period,week_3_4:period,month_2:period,month_3:period}))
            }
            if(mode==='mixed')return calls.length%2?ok([]):{ok:false,message:'AI limit',retryAt:Date.now()+12*3600000}
            if(mode==='quota'&&calls.length===2)return {ok:false,message:'Service resting'}
            if(mode==='quota'||mode==='transient'||mode==='off')return {ok:false,message:'AI limit',retryAt:mode==='quota'?Date.now()+3600000:undefined}
            if(opts.system.includes('matching'))return mode==='busy'?delay(ok([])):ok([{n:'1',fit:8}])
            return delay({ok:true,text:'Sample letter'})
          }
        }
        function latestSave(s){events.push('save');window.latest=s;sessionStorage.setItem('saved',JSON.stringify(s))}
        """)
        def button(label):
            return page.get_by_role('button',name=label,exact=True).first
        def click(label):
            button(label).click()
        def start(case):
            page.goto('https://fixture.invalid/index.html?test='+case+'#'+case)
            if case not in ['storage','first','key','firstQuota']:
                click('Jobs')
        def settle():
            page.evaluate('()=>new Promise(end=>requestAnimationFrame(()=>requestAnimationFrame(()=>end())))')
            assert not errors, errors
        def phone():
            click('LinkedIn')
            click('Connect my phone')
            click('Read my LinkedIn')
            page.wait_for_function("window.token==='token'")
        def reset():
            click('Settings')
            click('Start over')
            click('Yes, clear it')
            page.wait_for_function("events.includes('reset')")
        for case in ['first','key']:
            start(case)
            click('Start')
            click('Connect my phone')
            click('Read my LinkedIn')
            if case=='first':
                page.wait_for_function('!!window.finish')
                click('Cancel')
                button('Connect my phone').wait_for()
                page.evaluate('finish()')
                settle()
                assert page.evaluate('cancelled && !calls.length && !events.length')
            else:
                page.get_by_text('Your AI key is unavailable.',exact=True).wait_for()
                click('Back')
                click('Change AI key')
                page.get_by_label('Zhipu AI key').wait_for()
            print('PASS onboarding',case)

        for case in ['phone','letter','boards','latePlan','profile']:
            start(case)
            if case in ['phone','profile']:
                phone()
                if case=='profile':
                    click('Continue')
            elif case=='latePlan':
                click('Plan')
                click('Make a new plan')
            else:
                click('Write letter' if case=='letter' else 'Search now')
            page.wait_for_function('!!window.finish')
            reset()
            page.wait_for_function('!!document.querySelector(".ob")')
            before=page.evaluate('[events,calls]')
            page.evaluate('finish()')
            settle()
            assert page.evaluate('[events,calls]')==before and 'file' not in before[0] and 'save' not in before[0]
            if case=='phone':
                assert page.evaluate('cancelled && !calls.length')
            print('PASS reset during',case)

        for case in ['ids','restart','remote','rank','partial']:
            start(case)
            if case!='restart':
                click('Search now')
                page.wait_for_function('!!window.latest')
            if case=='ids':
                assert page.evaluate('new Set(latest.jobs.map(j=>j.id)).size===2')
                click('Write letter')
                page.evaluate('finish()')
                page.wait_for_function('latest.letters.length===1')
                click('Jobs')
            if case in ['ids','restart']:
                assert page.get_by_role('button',name='Read letter').count()==1
                assert page.get_by_role('button',name='Write letter').count()==1
            else:
                assert page.evaluate('latest.jobs.length===1 && latest.jobs[0].remote')
                page.get_by_label('Remote only').check()
                assert page.locator('main .job-title').count()==1
                if case=='partial':
                    assert 'unavailable' in page.locator('.helper-line').inner_text()
            print('PASS',case)

        start('plan')
        click('Plan')
        click('Make a new plan')
        page.get_by_text("I couldn't finish the plan.").wait_for()
        assert '1 of 2' in page.locator('main').inner_text() and not page.evaluate('window.latest')
        start('resetFailed')
        reset()
        page.get_by_text('Could not clear',exact=False).wait_for()
        click('Jobs')
        assert page.locator('.job-title').count()==1
        start('storage')
        button('Retry loading').wait_for()
        page.evaluate('fail=false')
        click('Retry loading')
        page.locator('[data-task-id="quick:0"]').uncheck()
        page.wait_for_function('!!window.latest')
        page.evaluate('fail=true')
        page.locator('[data-task-id="quick:0"]').check()
        button('Retry saving').wait_for()
        click('Settings')
        page.locator('#auto').check()
        page.evaluate('fail=false')
        click('Retry saving')
        page.wait_for_function("window.options?.autoSearch && latest.done.includes('quick:0')")
        button('Retry saving').wait_for(state='hidden')
        print('PASS invalid plan, failed reset, load and write retries')

        for case in ['busy','failedProfile','refresh','hired']:
            start(case)
            if case=='busy':
                click('Search now')
            phone()
            button('Continue').wait_for()
            assert page.evaluate("calls.every(prompt=>!prompt.includes('ArchiveMarker'))")
            if case=='busy':
                assert button('Continue').is_disabled() and not page.evaluate('window.latest')
                page.evaluate('finish()')
                expect(button('Continue')).to_be_enabled()
                print('PASS busy refresh')
                continue
            click('Continue')
            if case=='failedProfile':
                page.get_by_text('Could not update your profile.',exact=False).wait_for()
                assert not page.evaluate('window.latest')
            else:
                page.wait_for_function("window.latest?.linkedin?.name==='New' && latest.profile.name==='New'")
                if case=='refresh':
                    page.get_by_text("The job boards didn't answer.").wait_for()
                else:
                    assert 'boards' not in page.evaluate('events')
            print('PASS',case)

        for case in ['quota','transient','off']:
            start(case)
            click('Search now')
            page.get_by_text('AI limit',exact=True).wait_for()
            page.evaluate('offset=16*60000;tick()')
            settle()
            assert page.evaluate('calls.length')==(2 if case=='transient' else 1)
            if case=='quota':
                click('Search now')
                page.get_by_text('Service resting',exact=True).wait_for()
                page.evaluate('offset=35*60000;tick()')
                settle()
                assert page.evaluate('calls.length===2')
                page.evaluate('offset=61*60000;tick()')
                page.wait_for_function('calls.length===3')
            print('PASS retry timing',case)
        start('mixed')
        click('Search now')
        page.wait_for_function('window.latest?.jobs.length===26')
        page.evaluate('offset=7*3600000;tick()')
        settle()
        assert page.evaluate('calls.length===2')
        page.evaluate('offset=13*3600000;tick()')
        page.wait_for_function('calls.length===4')
        print('PASS mixed quota across 26 jobs')
        for case in ['period','guide']:
            start(case)
            page.evaluate('tick()')
            page.wait_for_function('!!window.note')
            task='week_1_2:0' if case=='period' else 'profile:about'
            assert page.evaluate('note.taskId')==task
            page.evaluate('openTask(note.taskId)')
            expect(page.locator(f'[data-task-id="{task}"]')).to_be_focused()
            page.keyboard.press('Space')
            page.wait_for_function('window.latest?.done.includes(note.taskId)')
            click('Jobs')
            page.evaluate('openTask(note.taskId)')
            settle()
            assert page.locator('.job-title').count()==1 and page.locator('.job-search').count()==1
            print('PASS reminder',case)
        start('letter')
        click('Write letter')
        click('Settings')
        click('Start over')
        expect(button('Cancel')).to_be_focused()
        page.evaluate('finish()')
        page.wait_for_function('window.latest?.letters.length===1')
        expect(page.get_by_role('dialog')).to_be_visible()
        page.keyboard.press('Escape')
        expect(button('Start over')).to_be_focused()
        assert page.evaluate('events.join() === "file,save"')
        page.locator('.rail-item').filter(has_text='Letters').click()
        expect(page.locator('.paper')).to_have_text('Sample letter')
        print('PASS background draft preserves reset dialog and keyboard focus')

        start('clipboard')
        page.locator('.rail-item').filter(has_text='Letters').click()
        click('Copy letter')
        click('Second · Sample')
        page.evaluate('finish()')
        settle()
        expect(button('Copy letter')).to_be_enabled()
        click('Copy letter')
        page.get_by_role('alert').wait_for()
        click('Copy letter')
        expect(button('Copied')).to_be_visible()
        assert page.evaluate("copies.join()==='First,Second,Second'")
        print('PASS letter copy selection, failure and retry')

        start('boards')
        click('Search now')
        click('Today')
        click('I got the job')
        click('Keep searching')
        page.evaluate('window.old=finish')
        click('Search now')
        page.evaluate('old()')
        settle()
        assert page.evaluate('!calls.length && !latest.lastSearchAt')
        expect(button('Searching…')).to_be_disabled()
        page.evaluate('finish()')
        page.wait_for_function('!!latest.lastSearchAt')
        assert page.evaluate('calls.length===1')
        print('PASS paused search cannot overwrite resumed search')

        start('auto')
        page.evaluate('tick()')
        page.wait_for_function('!!window.finish')
        click('Settings')
        page.locator('#auto').uncheck()
        page.evaluate('finish()')
        settle()
        assert page.evaluate('!calls.length && !window.latest && options.autoSearch===false')
        click('Search now')
        page.evaluate('finish()')
        page.wait_for_function('!!window.latest')
        assert page.evaluate('calls.length===1')
        print('PASS stop automatic search and allow manual search')

        start('settings')
        click('Settings')
        click('Check again')
        click('Sign out')
        page.get_by_text('Sign out failed.',exact=False).wait_for()
        click('Sign out')
        expect(button('Sign out')).to_have_count(0)
        click('Open folder')
        page.get_by_text('Could not open the letters folder.',exact=False).wait_for()
        click('Open folder')
        expect(page.get_by_role('alert')).to_have_count(0)
        print('PASS sign-in check, sign-out and folder recovery')

        start('analysis')
        phone()
        click('Retry analysis')
        page.get_by_text('New · Developer',exact=True).wait_for()
        assert page.evaluate('reads===1 && calls.length===2 && !window.latest')
        click('Read again')
        click('Read my LinkedIn')
        click('Discard import')
        button('Connect my phone').wait_for()
        assert page.evaluate('reads===2 && calls.length===3 && !window.latest')
        print('PASS retry analysis without rereading, preview and discard')

        start('blank')
        click('Write letter')
        page.get_by_text("I couldn't finish the letter",exact=False).wait_for()
        assert page.evaluate('!events.length && calls.length===1')
        print('PASS empty AI draft creates no export')

        start('switchKey')
        click('Search now')
        page.wait_for_function('!!window.finish')
        click('Settings')
        click('Use my own key')
        page.get_by_label('Zhipu AI key').fill('synthetic')
        click('Connect')
        button('Change key').wait_for()
        page.evaluate('finish()')
        settle()
        assert page.evaluate('stops===1 && !window.latest')
        page.evaluate('tick()')
        page.wait_for_function('!!window.latest')
        assert page.evaluate('calls.length===2')
        print('PASS old relay quota does not follow the new key')

        start('reading')
        click('Write letter')
        page.locator('.rail-item').filter(has_text='Letters').click()
        expect(page.locator('.paper')).to_have_text('First')
        page.evaluate('finish()')
        page.wait_for_function('window.latest?.letters.length===3')
        expect(page.locator('.paper')).to_have_text('First')
        click('Data Engineer · Example Labs')
        expect(page.locator('.paper')).to_have_text('Sample letter')
        print('PASS late draft preserves selected letter')

        start('replace')
        click('Plan')
        click('Make a new plan')
        click('Today')
        page.locator('[data-task-id="profile:about"]').click()
        page.wait_for_function("window.latest?.done.includes('profile:about')")
        page.evaluate('finish()')
        page.wait_for_function("window.latest?.roadmap.summary==='New plan'")
        assert page.evaluate("latest.done.join()==='profile:about'")
        start('restart')
        click('Plan')
        expect(page.locator('.plan-count')).to_contain_text('0 of 5')
        expect(page.get_by_text('New plan',exact=True)).to_be_visible()
        click('Today')
        expect(page.locator('[data-task-id="profile:about"]')).to_have_count(0)
        print('PASS concurrent profile progress survives plan replacement and restart')

        start('firstQuota')
        click('Start')
        click('Connect my phone')
        click('Read my LinkedIn')
        click('Continue')
        page.get_by_text('AI limit',exact=True).wait_for()
        settle()
        assert page.evaluate("!latest.profile.job_ready && !latest.roadmap && calls.length===3 && events.filter(e=>e==='boards').length===1")
        start('restart')
        click('Profile')
        expect(page.locator('main h1')).to_have_text('New')
        print('PASS first profile survives search quota without an extra plan call')
        page.set_viewport_size({'width':960,'height':640})
        page.emulate_media(reduced_motion='reduce')
        start('earlyScores')
        expect(page.locator('.job-fit em')).to_have_text(['Within reach','Reachability','Not rated'])
        expect(page.locator('.job-fit.strong')).to_have_count(1)
        expect(page.get_by_label('Within reach 8 out of 10')).to_be_visible()
        expect(page.get_by_label('Reachability 7 out of 10')).to_be_visible()
        click('Today')
        expect(page.locator('.metrics dd').nth(1)).to_have_text('1')
        print('PASS early career scores agree with dashboard at the threshold')

        start('workspace')
        expect(page.locator('main h1')).to_be_focused()
        titles=page.locator('.job-title')
        expect(titles).to_have_text(['Data Engineer','Remote Analyst'])
        page.get_by_label('Sort by').select_option('fit')
        expect(titles).to_have_text(['Remote Analyst','Data Engineer'])
        page.get_by_label('Remote only').check()
        expect(titles).to_have_text(['Remote Analyst'])
        click('Clear filters')
        expect(page.get_by_role('searchbox')).to_be_focused()
        expect(titles).to_have_text(['Remote Analyst','Data Engineer'])
        page.get_by_label('Sort by').select_option('recommended')
        expect(titles).to_have_text(['Data Engineer','Remote Analyst'])
        print('PASS sort, filter, clear, focus and recommended order')

        for label in ['Today','Jobs','Letters','Plan','LinkedIn','Profile','Settings']:
            click(label)
            expect(page.locator('main h1')).to_be_focused()
            assert page.locator('main').evaluate('e=>e.scrollWidth<=e.clientWidth')
            assert page.locator('.rail-item[aria-current=page]').inner_text().startswith(label)
        click('Today')
        expect(page.locator('.job-why')).to_be_visible()
        expect(page.locator('.metrics dt span')).to_have_count(4)
        assert page.locator('.metrics dt').evaluate_all("els=>els.every(e=>e.querySelectorAll('svg').length===1)")
        expect(page.locator('.job-fit.strong')).to_contain_text('Strong fit')
        expect(page.locator('.job-details').first).to_contain_text('Sample')
        print('PASS minimum window navigation, heading focus and visible match details')

        click('I got the job')
        page.wait_for_function("latest.status==='hired'")
        expect(button('Search now')).to_be_disabled()
        click('Jobs')
        expect(button('Search now')).to_be_disabled()
        click('Today')
        click('Keep searching')
        page.wait_for_function("latest.status==='searching'")
        expect(button('Search now')).to_be_enabled()
        assert page.evaluate("events.join()==='save,save' && !calls.length && latest.jobs.length===2")
        print('PASS pause and resume preserve jobs without an unexpected search')

        click('Settings')
        for selector,field in [('autostart','autoStart'),('remind','remind'),('sounds','sounds')]:
            switch=page.locator('#'+selector)
            for value in [True,False]:
                switch.set_checked(value)
                page.wait_for_function('([key,value])=>window.options?.[key]===value',arg=[field,value])
        click('Use my own key')
        key=page.get_by_label('Zhipu AI key')
        key.fill('   ')
        key.press('Enter')
        settle()
        expect(key).to_be_visible()
        expect(button('Connect')).to_be_disabled()
        print('PASS preference toggles and blank key keyboard guard')
        for state, message in [
            ({'step':'bridge-error'}, 'service is unavailable'),
            ({'step':'usb-permission'}, 'needs USB access'),
            ({'step':'offline'}, 'connection is offline'),
            ({'step':'iphone'}, 'iPhone'),
            ({'step':'select-usb'}, 'one Android phone'),
            ({'step':'allow'}, 'tap Allow'),
            ({'step':'debug-off','guide':'samsung','brand':'Samsung'}, 'USB debugging is off'),
            ({'step':'ready','problem':'locked','name':'Sample'}, 'screen is locked'),
            ({'step':'ready','problem':'no-linkedin','name':'Sample'}, 'LinkedIn is not on it'),
        ]:
            page.goto('https://fixture.invalid/index.html?phone='+state.get('problem',state['step'])+'#first')
            page.evaluate('state=>{window.api.phoneState=async()=>state}',state)
            click('Start')
            click('Connect my phone')
            expect(page.locator('h1')).to_contain_text(message)
            expect(button('Read my LinkedIn')).to_have_count(0)
            assert page.locator('main').evaluate('e=>e.scrollWidth<=e.clientWidth')
            click('Back')
            expect(button('Connect my phone')).to_be_visible()
            assert page.evaluate('!reads && !calls.length && !events.length')
        print('PASS nine USB setup and recovery states without reading data')
        assert not errors,errors
    finally:
        b.close()
