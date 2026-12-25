// Included in the launcher's implementation. There is no global key monitor,
// clipboard watcher or generic AXValue (whole-editor) fallback. Only a Service
// invocation can bind an editor and only the current bounded line is eligible.
- (AXUIElementRef)copyEditor {
    AXUIElementRef system = AXUIElementCreateSystemWide();
    if (!system) return 0;
    AXUIElementSetMessagingTimeout(system, 0.18f);
    CFTypeRef item = 0;
    AXUIElementCopyAttributeValue(system, (CFStringRef)@"AXFocusedUIElement", &item);
    CFRelease(system);
    if (item && CFGetTypeID(item) != AXUIElementGetTypeID()) { CFRelease(item); return 0; }
    return (AXUIElementRef)item;
}
- (NSString *)stringFrom:(AXUIElementRef)item key:(NSString *)key parameter:(CFTypeRef)param {
    CFTypeRef value = 0;
    if (param) AXUIElementCopyParameterizedAttributeValue(item,(CFStringRef)key,param,&value);
    else AXUIElementCopyAttributeValue(item,(CFStringRef)key,&value);
    if (!value) return nil;
    if (CFGetTypeID(value) != CFStringGetTypeID()) { CFRelease(value); return nil; }
    return [(NSString *)value autorelease];
}
- (BOOL)editable:(AXUIElementRef)item {
    NSString *role = [self stringFrom:item key:@"AXRole" parameter:0];
    if (![role isEqualToString:@"AXTextArea"] && ![role isEqualToString:@"AXTextField"]) return NO;
    NSString *sub = [self stringFrom:item key:@"AXSubrole" parameter:0];
    if (sub && ![sub isEqualToString:@"AXUnknown"] && ![sub isEqualToString:@"AXStandardTextField"]) return NO;
    Boolean writable = 0;
    return AXUIElementIsAttributeSettable(item,(CFStringRef)@"AXValue",&writable)==kAXErrorSuccess && writable;
}
- (BOOL)sameEditor {
    if (!liveEditor || !AXIsProcessTrusted()) return NO;
    AXUIElementRef now = [self copyEditor];
    if (!now) return NO;
    BOOL same = CFEqual(liveEditor, now);
    CFRelease(now);
    return same && [self editable:liveEditor];
}
- (BOOL)rangeFrom:(CFTypeRef)value into:(CFRange *)range {
    return value && CFGetTypeID(value)==AXValueGetTypeID() &&
        AXValueGetType((AXValueRef)value)==kAXValueCFRangeType &&
        AXValueGetValue((AXValueRef)value,kAXValueCFRangeType,range) &&
        range->location>=0 && range->length>=0;
}
- (NSString *)currentLine {
    if (![self sameEditor]) return nil;
    CFTypeRef v = 0;
    CFRange caret;
    AXUIElementCopyAttributeValue(liveEditor,(CFStringRef)@"AXSelectedTextRange",&v);
    BOOL valid = [self rangeFrom:v into:&caret];
    if (v) CFRelease(v);
    if (!valid) return nil;
    CFTypeRef line = 0;
    AXUIElementCopyParameterizedAttributeValue(liveEditor,(CFStringRef)@"AXLineForIndex",
        (CFTypeRef)[NSNumber numberWithLong:caret.location],&line);
    if (!line) return nil;
    if (CFGetTypeID(line)!=CFNumberGetTypeID()) { CFRelease(line); return nil; }
    v = 0;
    AXUIElementCopyParameterizedAttributeValue(liveEditor,(CFStringRef)@"AXRangeForLine",line,&v);
    CFRelease(line);
    if (!v) return nil;
    CFRange range;
    valid = [self rangeFrom:v into:&range] && range.location<=caret.location &&
        caret.location-range.location<=range.length;
    NSString *text = nil;
    if (valid) text = !caret.length && range.length && range.length<=500 ?
        [self stringFrom:liveEditor key:@"AXStringForRange" parameter:v] : @"";
    CFRelease(v);
    return [text length] <= 500 ? text : @"";
}
- (void)preparePanel {
    if (livePanel) return;
    NSRect frame = [[NSScreen mainScreen] visibleFrame];
    NSRect rect = NSMakeRect(frame.origin.x+frame.size.width-438,frame.origin.y+20,418,168);
    // Titled and nonactivating NSPanel, buffered backing store.
    livePanel = [[NSPanel alloc] initWithContentRect:rect styleMask:129 backing:2 defer:NO];
    [livePanel setTitle:@"Isogrammer · 本机实时润色"];
    [livePanel setFloatingPanel:YES];
    [livePanel setHidesOnDeactivate:NO];
    [livePanel setBecomesKeyOnlyIfNeeded:YES];
    liveLabel = [NSTextField wrappingLabelWithString:@""];
    [liveLabel setFrame:NSMakeRect(15,49,388,106)];
    [[livePanel contentView] addSubview:liveLabel];
    copySuggestion = [NSButton buttonWithTitle:@"复制建议" target:self action:@selector(copyLive:)];
    [copySuggestion setFrame:NSMakeRect(10,10,112,32)];
    [[livePanel contentView] addSubview:copySuggestion];
    NSButton *stop = [NSButton buttonWithTitle:@"停止实时润色" target:self action:@selector(endLive:)];
    [stop setFrame:NSMakeRect(265,10,141,32)];
    [[livePanel contentView] addSubview:stop];
}
- (void)resetLive {
    if (waiting) [self send:@"live-stop"];
    waiting=NO;
    revision++;
    [lastLine release]; lastLine=nil;
    [suggestion release]; suggestion=nil;
    [copySuggestion setEnabled:NO];
    [liveLabel setToolTip:nil];
    [liveLabel setStringValue:@""];
    quietTicks=0;
}
- (void)endLive:(id)sender {
    [liveTimer invalidate]; liveTimer=nil;
    [self resetLive];
    if (liveEditor) { CFRelease(liveEditor); liveEditor=0; }
    [livePanel orderOut:nil];
}
- (void)copyLive:(id)sender {
    if (!suggestion || ![[self currentLine] isEqualToString:lastLine]) { [self endLive:nil]; return; }
    NSPasteboard *clipboard=[NSPasteboard generalPasteboard];
    [clipboard clearContents];
    if ([clipboard setString:suggestion forType:@"public.utf8-plain-text"])
        [liveLabel setStringValue:@"已复制建议。请核对后手动粘贴，原文未修改。"];
}
- (void)pollLive:(id)sender {
    NSString *text=[self currentLine];
    if (!text) { [self endLive:nil]; return; }
    if (![lastLine isEqualToString:text]) {
        [self resetLive];
        lastLine=[text retain];
        [liveLabel setStringValue:[text length]>=10 ? @"本机检查已开启，停笔后显示建议。" :
            @"仅检查这个输入框的当前行（10–500 个字符）。切换窗口或输入框会停止。"];
        return;
    }
    if ([text length]<10 || quietTicks>=3 || ++quietTicks!=3) return;
    waiting=YES;
    [liveLabel setStringValue:@"正在本机核对当前行…"];
    [self send:[NSString stringWithFormat:@"live %lu %@",revision,[[text dataUsingEncoding:4] base64EncodedStringWithOptions:0]]];
}
- (void)liveSelection:(NSPasteboard *)board userData:(NSString *)data error:(NSString **)error {
    sent=YES;
    [self endLive:nil];
    if (!AXIsProcessTrusted()) {
        if (error) *error=@"实时检查需要辅助功能权限。若愿意授权，请到“系统设置 → 隐私与安全性 → 辅助功能”添加 Isogrammer，然后重新选择服务。手动选区功能无需此权限。";
        return;
    }
    NSString *requested=[board stringForType:@"public.utf8-plain-text"];
    liveEditor=[self copyEditor];
    if (!liveEditor || ![requested length] || [requested length]>500 || ![self editable:liveEditor] ||
        ![[self stringFrom:liveEditor key:@"AXSelectedText" parameter:0] isEqualToString:requested] ||
        ![self currentLine]) {
        [self endLive:nil];
        if (error) *error=@"请在可编辑文本框中选中 1–500 个字符后重试。当前应用可能不提供文本接口，请改用选区润色。";
        return;
    }
    [self preparePanel];
    [liveLabel setStringValue:@"已为当前输入框开启本机建议。继续输入，切换焦点后停止。"];
    [livePanel orderFrontRegardless];
    liveTimer=[NSTimer scheduledTimerWithTimeInterval:0.5 target:self selector:@selector(pollLive:) userInfo:nil repeats:YES];
}
- (void)handleResponse:(NSString *)line {
    if (!waiting || !liveEditor) return;
    NSArray *parts=[line componentsSeparatedByString:@" "];
    if ([parts count]!=4 || ![[parts objectAtIndex:0] isEqualToString:@"suggest"] ||
        ![[parts objectAtIndex:1] isEqualToString:[NSString stringWithFormat:@"%lu",revision]]) return;
    waiting=NO;
    if (![[self currentLine] isEqualToString:lastLine]) { [self pollLive:nil]; return; }
    NSString *kind=[parts objectAtIndex:2];
    if ([kind isEqualToString:@"edit"]) {
        NSData *bytes=[[NSData alloc] initWithBase64EncodedString:[parts objectAtIndex:3] options:0];
        if (bytes) suggestion=[[NSString alloc] initWithData:bytes encoding:4];
        [bytes release];
        if ([suggestion length]) {
            [liveLabel setStringValue:suggestion];
            [liveLabel setToolTip:suggestion];
            [copySuggestion setEnabled:YES];
            return;
        }
    }
    if ([kind isEqualToString:@"skip"]) [liveLabel setStringValue:@"已跳过此行。请勿输入密码、验证码或敏感信息。"];
    else if ([kind isEqualToString:@"unchanged"]) [liveLabel setStringValue:@"这一行暂无建议。"];
    else [liveLabel setStringValue:@"未能在本机完成实时检查。请检查本机模型，并关闭远程模式。"];
}
- (void)readResponse:(id)notification {
    NSData *bytes=[responses availableData];
    if (![bytes length]) { [self endLive:nil]; return; }
    NSString *chunk=[[NSString alloc] initWithData:bytes encoding:4];
    if (chunk) {
        NSString *all=[(pendingResponse ? pendingResponse : @"") stringByAppendingString:chunk];
        NSArray *lines=[all componentsSeparatedByString:@"\n"];
        for (unsigned long i=0;i+1<[lines count];i++) [self handleResponse:[lines objectAtIndex:i]];
        [pendingResponse release]; pendingResponse=nil;
        if ([[lines lastObject] length]<=4096) pendingResponse=[[lines lastObject] retain];
        [chunk release];
    }
    if (!stopping) [responses waitForDataInBackgroundAndNotify];
}
