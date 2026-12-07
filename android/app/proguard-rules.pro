# UMRN Android ProGuard / R8 Keep Rules

# Retrofit / OkHttp / Gson models
-keepattributes Signature
-keepattributes *Annotation*
-keep class com.umrn.phonerecovery.data.model.** { *; }
-keepclassmembers class com.umrn.phonerecovery.data.model.** { *; }

# Keep Retrofit service interfaces
-keep,allowobfuscation,allowshrinking interface retrofit2.Call
-keep,allowobfuscation,allowshrinking class retrofit2.Response
-dontwarn okhttp3.**
-dontwarn okio.**

# Firebase Messaging service
-keep class com.umrn.phonerecovery.service.UmrnMessagingService { *; }

# Keep WebView JavaScript bridge methods and Android components
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.umrn.phonerecovery.service.** { *; }
