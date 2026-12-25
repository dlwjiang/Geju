import AppKit

extension Desktop {
    func valid(_ review:ToolReview,_ pane:Pane) -> Bool {
        pane.activeOwner && review.caller.matches(Probe.origin(review.caller.pid)) &&
          review.valid(pane.state,policy:toolGrants[review.workspace] ?? "",foreground:pane.view.foreground,at:mono())
    }
    func reviews(_ workspace:String,includeArguments:Bool) -> [JSON] {
        guard let w=layout.spaces.first(where:{$0.key==workspace}), toolGrants[workspace] != nil else { return [] }
        return w.tree.all.compactMap { key in
            guard let p=panes[key], let review=p.review, review.decision==nil, valid(review,p) else {return nil}
            return review.display(includeArguments:includeArguments)
        }
    }
    func showReview(_ p:Pane,_ fields:JSON) {
        guard var review=p.review, review.workspace==current.key, review.key==fields["review"] as? String,
              review.decision==nil, valid(review,p) else { inform("This review has expired.");return }
        let alert=NSAlert()
        alert.messageText="Allow \(p.state.adapter.rawValue) to use \(review.title) once?"
        alert.informativeText="In “\(clean(p.name,limit:50))” · \(clean(p.directory,limit:160))\nReview every argument. Choosing In Terminal leaves the decision to your CLI."
        let scroll=NSScrollView(frame:NSRect(x:0,y:0,width:510,height:230))
        scroll.hasVerticalScroller=true
        let text=NSTextView(frame:NSRect(origin:.zero,size:scroll.contentSize))
        text.font=NSFont.monospacedSystemFont(ofSize:12,weight:.regular)
        text.isEditable=false
        text.isRichText=false
        text.isVerticallyResizable=true
        text.textContainerInset=NSSize(width:9,height:7)
        text.string=review.arguments
        scroll.documentView=text
        alert.accessoryView=scroll
        alert.addButton(withTitle:"In Terminal")
        alert.addButton(withTitle:"Deny")
        alert.addButton(withTitle:"Allow Once")
        let answer=alert.runModal()
        var reply=fields
        reply["choice"]=answer == .alertThirdButtonReturn ? "allow" : answer == .alertSecondButtonReturn ? "deny" : "local"
        do {
            guard let live=p.review,live.key==review.key else {throw LocalRejection("stale_approval")}
            review=live
            try respond(p,reply)
            if reply["choice"] as? String=="local" {reveal(p.key)}
        } catch {inform("No decision sent. This review changed or was already answered.")}
    }

    func respond(_ p:Pane,_ fields:JSON) throws {
        guard var r=p.review,panes[p.key]===p,valid(r,p) else {throw LocalRejection("stale_approval")}
        try r.decide(fields,state:p.state,policy:toolGrants[r.workspace] ?? "",foreground:p.view.foreground,at:mono())
        p.review=r
        changed("review",p.key)
    }
    func hook(_ p:Pane,_ fields:JSON,pid:pid_t) throws -> JSON {
        guard p.activeOwner else { throw LocalRejection("owner_changed") }
        let modified=try p.session.observe(fields,at:nowMs())
        guard modified else {return [:]}
        changed("observation",p.key)
        guard fields["mode"] as? String=="PermissionRequest", let arguments=fields["preview"] as? String,
              let payload=fields["event"] as? JSON, let tool=payload["tool_name"] as? String,
              let w=layout.spaces.first(where:{$0.tree.all.contains(p.key)}), let policy=toolGrants[w.key],
              let pending=ToolReview(pane:p.key,workspace:w.key,policy:policy,caller:Probe.origin(pid),state:p.state,
                                     epoch:journal.epoch,foreground:p.view.foreground,title:tool,arguments:arguments,now:mono())
        else { return [:] }
        p.review=pending
        changed("review",p.key)
        return ["waiting":pending.key]
    }
    func collectDecision(_ p:Pane,_ fields:JSON,pid:pid_t) throws -> JSON {
        guard let r=p.review,r.key==fields["review"] as? String,r.caller.pid==pid,r.launch==fields["launch"] as? String,
              valid(r,p) else { throw LocalRejection("revoked") }
        guard let choice=r.decision else {return [:]}
        p.review=nil
        if choice != "local" { p.session.resolved(r.request,at:nowMs()) }
        changed("resolved",p.key)
        return ["choice":choice]
    }
}
