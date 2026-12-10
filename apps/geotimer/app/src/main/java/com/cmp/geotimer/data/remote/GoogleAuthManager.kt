package com.cmp.geotimer.data.remote

import android.content.Context
import android.content.Intent
import com.google.android.gms.auth.GoogleAuthUtil
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInAccount
import com.google.android.gms.auth.api.signin.GoogleSignInClient
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.android.gms.common.api.Scope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext

@Suppress("DEPRECATION")
class GoogleAuthManager(private val context: Context) {

    private val tasksScope = Scope(TASKS_SCOPE)

    private val signInOptions: GoogleSignInOptions by lazy {
        GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestEmail()
            .requestScopes(tasksScope)
            .build()
    }

    private val client: GoogleSignInClient by lazy {
        GoogleSignIn.getClient(context, signInOptions)
    }

    fun getSignInIntent(): Intent = client.signInIntent

    fun getLastSignedInAccount(): GoogleSignInAccount? =
        GoogleSignIn.getLastSignedInAccount(context)

    fun extractAccountFromIntent(data: Intent?): Result<GoogleSignInAccount> = runCatching {
        val task = GoogleSignIn.getSignedInAccountFromIntent(data)
        task.result
    }

    suspend fun getAccessToken(): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val account = getLastSignedInAccount()?.account
                ?: throw IllegalStateException("No Google account signed in.")
            GoogleAuthUtil.getToken(context, account, "oauth2:$TASKS_SCOPE")
        }
    }

    suspend fun signOut() {
        runCatching { client.signOut().await() }
    }

    companion object {
        const val TASKS_SCOPE = "https://www.googleapis.com/auth/tasks"
    }
}
