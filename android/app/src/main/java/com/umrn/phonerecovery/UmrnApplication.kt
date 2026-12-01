package com.umrn.phonerecovery

import android.app.Application
import com.umrn.phonerecovery.core.network.ApiClient
import com.umrn.phonerecovery.core.network.UmrnApiService
import com.umrn.phonerecovery.core.storage.SessionStore

class UmrnApplication : Application() {
    lateinit var sessionStore: SessionStore
        private set

    lateinit var apiService: UmrnApiService
        private set

    override fun onCreate() {
        super.onCreate()
        sessionStore = SessionStore(this)
        apiService = ApiClient.create(sessionStore)
    }
}
