package tw.ainubo.counter.trial;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Collections;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class TrialActivity extends Activity {
  private static final String VOICE = "https://nubo-jinxin-voice-test-testing.up.railway.app";
  private static final String ENTRY = VOICE + "/desk-guide";
  private static final String DEST_DIGEST = "0ac0e4749b86cc081dab7889199936269ae7bf329fe8e32d0a03f588da31c21f";
  private static final String MAP_DIGEST = "54c28d4837f7659ab48ff2f1fb9dd3ada578552cabf9ec6215ffd8bc8b9bf663";
  private static final long EXPIRES = Instant.parse("2026-12-26T16:00:00Z").toEpochMilli();
  private static final int MIC = 111;
  private WebView view;
  private PermissionRequest awaiting;
  private boolean registered;
  private String target;
  private FrameLayout root;
  private static String digest(String s) throws Exception {
    StringBuilder hex=new StringBuilder();
    for(byte b : MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)))
      hex.append(String.format(java.util.Locale.ROOT,"%02x", b&255));
    return hex.toString();
  }
  private int dp(int v) {return Math.round(getResources().getDisplayMetrics().density * v);}
  private void message(String t) {Toast.makeText(this,t,Toast.LENGTH_LONG).show();}
  private TextView words(String value,int size,int color) {
    TextView t=new TextView(this);t.setTextSize(size);t.setText(value);t.setTextColor(color);
    t.setPadding(0,dp(7),0,dp(7));t.setLineSpacing(dp(3),1);return t;
  }
  private boolean expired(){return System.currentTimeMillis() >= EXPIRES;}
  private static boolean voiceOrigin(Uri uri) {
    return uri!=null && (VOICE.equals(uri.toString()) || (VOICE+"/").equals(uri.toString()));
  }
  private static boolean trusted(String url){
    return url!=null && (url.equals(ENTRY) || (url.startsWith(ENTRY+"#") && url.substring(ENTRY.length()+1).matches("[a-f0-9]{48}")));
  }
  @Override public void onCreate(Bundle bundle) {
    super.onCreate(bundle);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    root=new FrameLayout(this);root.setBackgroundColor(Color.rgb(244,247,243));
    root.setOnApplyWindowInsetsListener((v,i)->{v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());return i;});
    setContentView(root);
    LinearLayout panel=new LinearLayout(this);
    panel.setOrientation(LinearLayout.VERTICAL);
    panel.setPadding(dp(24),dp(20),dp(24),dp(20));
    root.addView(panel,new FrameLayout.LayoutParams(Math.min(dp(640),getResources().getDisplayMetrics().widthPixels),-2,Gravity.CENTER));
    int ink=Color.rgb(16,57,50);
    panel.addView(words("AINUBO   /   錦新館",16,ink));
    panel.addView(words("自助機逐頁語音測試",26,ink));
    if(expired()){panel.addView(words("測試已結束，請回到正式版。",18,ink));return;}
    if(!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) ||
       !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
      panel.addView(words("請更新 Android System WebView 和 Chrome，再開啟測試 App。",18,ink));return;
    }
    panel.addView(words("請貼上完整測試連結，進入後選「錦新館原網址」。僅限館內人員，請勿使用真實旅客資料。",16,ink));
    EditText field=new EditText(this);
    field.setSingleLine(true);field.setTextColor(ink);field.setHint("貼上專屬測試連結");
    field.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
    field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
    field.setSaveEnabled(false);field.setMinHeight(dp(56));
    panel.addView(field);
    Button begin=new Button(this);
    begin.setText("開啟測試站");begin.setTextSize(17);begin.setMinHeight(dp(60));begin.setTextColor(Color.WHITE);
    begin.setBackgroundTintList(ColorStateList.valueOf(ink));
    panel.addView(begin);
    begin.setOnClickListener(v->{
      String link=field.getText().toString().trim();
      if(!trusted(link) || !link.contains("#")){message("請長按專屬測試連結，選擇複製連結後貼上。");return;}
      field.setText("");open(link);
    });
    panel.addView(words("獨立安裝，不會變更 X1。請於 12 月 27 日零時前測試。",13,ink));
    Intent intent=getIntent();
    if(Intent.ACTION_SEND.equals(intent.getAction())){
      String shared=intent.getStringExtra(Intent.EXTRA_TEXT);
      if(shared!=null){
        Matcher match=Pattern.compile(Pattern.quote(ENTRY)+"#[a-f0-9]{48}(?![a-f0-9])").matcher(shared);
        if(match.find()) field.setText(match.group());
      }
      setIntent(new Intent());
    }
  }
  private String asset() throws Exception {
    try(InputStream in=getAssets().open("observe.js"); ByteArrayOutputStream result=new ByteArrayOutputStream()){
      byte[] b=new byte[4096];int n;
      while((n=in.read(b))>0)result.write(b,0,n);
      return result.toString("UTF-8");
    }
  }
  private void open(String link) {
    if(expired() || view!=null)return;
    root.removeAllViews();
    view=new WebView(this);
    root.addView(view,new FrameLayout.LayoutParams(-1,-1));
    WebSettings cfg=view.getSettings();
    cfg.setJavaScriptEnabled(true);
    cfg.setDomStorageEnabled(true);
    cfg.setAllowFileAccess(false);
    cfg.setAllowContentAccess(false);
    cfg.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    cfg.setMediaPlaybackRequiresUserGesture(false);
    cfg.setSupportMultipleWindows(false);
    cfg.setCacheMode(WebSettings.LOAD_NO_CACHE);
    view.setSaveEnabled(false);
    view.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
    view.setWebViewClient(new WebViewClient(){
      @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
        String url=req.getUrl().toString();
        if(req.isForMainFrame())return !trusted(url);
        return !url.equals(target) && !url.equals(VOICE+"/desk-guide/demo") && !url.equals("about:blank");
      }
    });
    WebViewCompat.addWebMessageListener(view,"NuboPageSyncPilot",Collections.singleton(VOICE),
      (web, msg, origin, main, reply)->{
        if(!main || !voiceOrigin(origin) || !trusted(web.getUrl()) || expired()) {reply.postMessage("denied");return;}
        try{
          String input=msg.getData();
          if(input==null || input.length()>9000)throw new IllegalArgumentException();
          JSONObject data=new JSONObject(input);
          String dest=data.getString("target"), profile=data.getString("profile");
          if(!DEST_DIGEST.equals(digest(dest)) || !MAP_DIGEST.equals(digest(profile)))throw new IllegalArgumentException();
          if(!registered){
            String host="https://"+Uri.parse(dest).getHost();
            String script=asset().trim()+"("+JSONObject.quote(host)+",JSON.parse("+JSONObject.quote(profile)+"));";
            WebViewCompat.addDocumentStartJavaScript(web,script,Collections.singleton(host));
            target=dest;registered=true;
          }
          reply.postMessage("ready");
        }catch(Exception bad){reply.postMessage("denied");}
      });
    view.setWebChromeClient(new WebChromeClient(){
      @Override public void onPermissionRequest(PermissionRequest req){
        if(!canRecord(req) || awaiting!=null){req.deny();return;}
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)grantMic(req);
        else {awaiting=req;requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},MIC);}
      }
      @Override public void onPermissionRequestCanceled(PermissionRequest req){if(awaiting==req)awaiting=null;}
    });
    view.loadUrl(link);
    root.postDelayed(()->{if(!isFinishing() && view!=null){release();finish();}},Math.max(1,EXPIRES-System.currentTimeMillis()));
  }
  private boolean canRecord(PermissionRequest req){
    return view!=null && trusted(view.getUrl()) && !expired() && voiceOrigin(req.getOrigin())
      && req.getResources().length==1 && PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(req.getResources()[0]);
  }
  private void grantMic(PermissionRequest req){
    if(canRecord(req))req.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});else req.deny();
  }
  @Override public void onRequestPermissionsResult(int id,String[] p,int[] granted){
    super.onRequestPermissionsResult(id,p,granted);
    if(id==MIC && awaiting!=null){
      PermissionRequest req=awaiting;awaiting=null;
      if(granted.length==1 && granted[0]==PackageManager.PERMISSION_GRANTED)grantMic(req);else req.deny();
    }
  }
  private void release(){
    if(awaiting!=null){awaiting.deny();awaiting=null;}
    if(view!=null){view.stopLoading();root.removeView(view);view.destroy();view=null;}
  }
  @Override protected void onStop(){
    if(view!=null && awaiting==null && !isChangingConfigurations()){release();finish();}
    super.onStop();
  }
  @Override protected void onDestroy(){release();super.onDestroy();}
}
